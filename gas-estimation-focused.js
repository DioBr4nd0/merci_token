#!/usr/bin/env node
/**
 * Focused SOL Gas Fee Estimation Script for MERCI Token Contract
 * Tests deployment + 100 practical operations on devnet to estimate mainnet costs
 * 
 * Operations tested:
 * - Contract deployment cost (estimated)
 * - Mint creation
 * - Token account creation (5 accounts)
 * - Minting operations (40 operations)
 * - Transfer operations (40 operations)
 * - Airdrop operations (10 operations)
 * - Admin change operations (5 operations)
 * Total: ~100 operations
 */

const anchor = require("@coral-xyz/anchor");
const { 
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountInstruction,
  getAssociatedTokenAddress,
  ASSOCIATED_TOKEN_PROGRAM_ID,
} = require("@solana/spl-token");
const fs = require('fs');
const path = require('path');

// Global variables
let connection, provider, program, walletKeypair;
let startBalance, currentBalance;
let operationCosts = {};
let transactionCount = 0;

// ===========================================
// COST TRACKING UTILITIES
// ===========================================

async function recordBalance(operation) {
  const balance = await connection.getBalance(walletKeypair.publicKey);
  const balanceSOL = balance / anchor.web3.LAMPORTS_PER_SOL;
  
  if (!startBalance) {
    startBalance = balance;
    console.log(`💰 Starting SOL Balance: ${balanceSOL.toFixed(6)} SOL`);
    return balanceSOL;
  }
  
  const costLamports = currentBalance - balance;
  const costSOL = costLamports / anchor.web3.LAMPORTS_PER_SOL;
  
  if (operation && costLamports > 0) {
    if (!operationCosts[operation]) {
      operationCosts[operation] = { total: 0, count: 0, transactions: [] };
    }
    operationCosts[operation].total += costLamports;
    operationCosts[operation].count += 1;
    operationCosts[operation].transactions.push(costLamports);
    
    console.log(`💸 ${operation}: ${costSOL.toFixed(6)} SOL (${costLamports} lamports)`);
  }
  
  currentBalance = balance;
  return balanceSOL;
}

async function waitAndRecord(operation, txSignature = null) {
  // Wait for transaction confirmation
  if (txSignature) {
    try {
      await connection.confirmTransaction(txSignature);
      await new Promise(resolve => setTimeout(resolve, 500)); // Wait for balance update
    } catch (error) {
      console.log(`⚠️ Transaction confirmation warning: ${error.message.slice(0, 50)}...`);
    }
  }
  
  transactionCount++;
  return await recordBalance(operation);
}

// ===========================================
// TEST OPERATIONS
// ===========================================

async function initializeGasTest() {
  console.log("🚀 Focused SOL Gas Fee Estimation Test on DEVNET...\n");

  // Configure connection
  connection = new anchor.web3.Connection("https://api.devnet.solana.com", "confirmed");
  
  // Load wallet
  try {
    const keypairPath = path.join(require('os').homedir(), '.config/solana/id.json');
    const keypairData = JSON.parse(fs.readFileSync(keypairPath, 'utf8'));
    walletKeypair = anchor.web3.Keypair.fromSecretKey(new Uint8Array(keypairData));
    console.log("📝 Loaded wallet:", walletKeypair.publicKey.toString());
  } catch (error) {
    throw new Error("❌ Could not load wallet. Make sure you have a Solana wallet configured.");
  }

  const wallet = new anchor.Wallet(walletKeypair);
  provider = new anchor.AnchorProvider(connection, wallet, anchor.AnchorProvider.defaultOptions());
  anchor.setProvider(provider);

  // Load program
  try {
    program = anchor.workspace.MerciToken;
    console.log("✅ Loaded program:", program.programId.toString());
  } catch (error) {
    throw new Error("❌ Could not load program. Make sure it's deployed to devnet.");
  }

  // Record starting balance
  await recordBalance();
  currentBalance = startBalance;
  
  console.log("\n" + "=".repeat(60));
  console.log("🔥 STARTING FOCUSED GAS FEE ESTIMATION (100 operations)");
  console.log("=".repeat(60));
}

async function testMintCreation() {
  console.log("\n📦 Testing Mint Creation...");
  
  const mint = anchor.web3.Keypair.generate();
  
  // Derive PDA addresses
  const [mintAuthority] = anchor.web3.PublicKey.findProgramAddressSync(
    [Buffer.from("mint_authority")],
    program.programId
  );
  
  const [mintConfig] = anchor.web3.PublicKey.findProgramAddressSync(
    [Buffer.from("mint_config"), mint.publicKey.toBytes()],
    program.programId
  );
  
  const tx = await program.methods
    .createMint(9)
    .accounts({
      mint: mint.publicKey,
      mintConfig: mintConfig,
      mintAuthority: mintAuthority,
      payer: walletKeypair.publicKey,
      rent: anchor.web3.SYSVAR_RENT_PUBKEY,
      systemProgram: anchor.web3.SystemProgram.programId,
      tokenProgram: TOKEN_PROGRAM_ID,
    })
    .signers([mint, walletKeypair])
    .rpc();
    
  await waitAndRecord("Mint Creation", tx);
  
  return { mint: mint.publicKey, mintAuthority, mintConfig };
}

async function testTokenAccountCreation(mint, owner, ownerName) {
  console.log(`🏦 Creating Token Account for ${ownerName}...`);
  
  const associatedTokenAccount = await getAssociatedTokenAddress(
    mint,
    owner,
    false,
    TOKEN_PROGRAM_ID,
    ASSOCIATED_TOKEN_PROGRAM_ID
  );

  const instruction = createAssociatedTokenAccountInstruction(
    walletKeypair.publicKey,
    associatedTokenAccount,
    owner,
    mint,
    TOKEN_PROGRAM_ID,
    ASSOCIATED_TOKEN_PROGRAM_ID
  );

  const transaction = new anchor.web3.Transaction().add(instruction);
  const tx = await provider.sendAndConfirm(transaction, [walletKeypair]);
  
  await waitAndRecord("Token Account Creation", tx);
  
  return associatedTokenAccount;
}

async function testMinting(mint, mintConfig, mintAuthority, toAccount, amount, description) {
  const tx = await program.methods
    .mintTokens(new anchor.BN(amount))
    .accounts({
      mint: mint,
      to: toAccount,
      mintConfig: mintConfig,
      mintAuthority: mintAuthority,
      authority: walletKeypair.publicKey,
      tokenProgram: TOKEN_PROGRAM_ID,
    })
    .signers([walletKeypair])
    .rpc();
    
  await waitAndRecord(`Mint: ${description}`, tx);
  return tx;
}

async function testTransfer(fromAccount, toAccount, amount, authority, description) {
  const tx = await program.methods
    .transferTokens(new anchor.BN(amount))
    .accounts({
      from: fromAccount,
      to: toAccount,
      authority: authority.publicKey,
      tokenProgram: TOKEN_PROGRAM_ID,
    })
    .signers([authority])
    .rpc();
    
  await waitAndRecord(`Transfer: ${description}`, tx);
  return tx;
}

async function testAirdrop(mint, mintAuthority, toAccount, description) {
  const tx = await program.methods
    .airdrop()
    .accounts({
      mint: mint,
      to: toAccount,
      mintAuthority: mintAuthority,
      tokenProgram: TOKEN_PROGRAM_ID,
    })
    .rpc();
    
  await waitAndRecord(`Airdrop: ${description}`, tx);
  return tx;
}

async function testAdminChange(mintConfig, mint, newAdmin, description) {
  const tx = await program.methods
    .changeAdmin(newAdmin)
    .accounts({
      mintConfig: mintConfig,
      mint: mint,
      currentAdmin: walletKeypair.publicKey,
    })
    .signers([walletKeypair])
    .rpc();
    
  await waitAndRecord(`Admin Change: ${description}`, tx);
  return tx;
}

// ===========================================
// MAIN TEST EXECUTION
// ===========================================

async function runFocusedGasEstimation() {
  try {
    await initializeGasTest();
    
    console.log("\n" + "=".repeat(60));
    console.log("🎯 PHASE 1: SETUP OPERATIONS");
    console.log("=".repeat(60));
    
    // Add estimated deployment cost (based on typical Solana program deployment)
    const estimatedDeploymentCost = 2.5 * anchor.web3.LAMPORTS_PER_SOL; // ~2.5 SOL typical deployment cost
    operationCosts["Contract Deployment (estimated)"] = { 
      total: estimatedDeploymentCost, 
      count: 1, 
      transactions: [estimatedDeploymentCost] 
    };
    console.log(`💸 Contract Deployment (estimated): 2.500000 SOL (2500000000 lamports)`);
    
    // 1. Create mint
    const { mint, mintAuthority, mintConfig } = await testMintCreation();
    
    // 2. Create test users and their token accounts (5 accounts)
    console.log("\n📊 Creating test users and token accounts...");
    const testUsers = [];
    const testTokenAccounts = [];
    
    for (let i = 0; i < 5; i++) {
      const user = anchor.web3.Keypair.generate();
      const tokenAccount = await testTokenAccountCreation(mint, user.publicKey, `User${i+1}`);
      testUsers.push(user);
      testTokenAccounts.push(tokenAccount);
    }
    
    // Create token account for main wallet
    const mainTokenAccount = await testTokenAccountCreation(mint, walletKeypair.publicKey, "Main Wallet");
    
    console.log("\n" + "=".repeat(60));
    console.log("🎯 PHASE 2: PRACTICAL OPERATIONS (100 operations)");
    console.log("=".repeat(60));
    
    let operationCount = 0;
    
    // MINTING OPERATIONS (40 operations)
    console.log("\n🖨️ Testing Minting Operations (40 operations)...");
    for (let i = 0; i < 40; i++) {
      const userIdx = i % testUsers.length;
      const amount = (i + 1) * 1000000000; // 1, 2, 3... tokens
      
      try {
        await testMinting(mint, mintConfig, mintAuthority, testTokenAccounts[userIdx], amount, `${amount/1000000000} tokens to User${userIdx+1}`);
        operationCount++;
        
        if (operationCount % 10 === 0) {
          const currentSOL = await recordBalance();
          const totalSpent = (startBalance - (currentSOL * anchor.web3.LAMPORTS_PER_SOL)) / anchor.web3.LAMPORTS_PER_SOL;
          console.log(`  📈 Progress: ${operationCount}/100 operations | Spent: ${totalSpent.toFixed(6)} SOL`);
        }
      } catch (error) {
        console.log(`  ⚠️ Mint operation ${i+1} failed: ${error.message.slice(0, 50)}...`);
        operationCount++;
      }
    }
    
    // TRANSFER OPERATIONS (40 operations)
    console.log("\n💸 Testing Transfer Operations (40 operations)...");
    for (let i = 0; i < 40; i++) {
      const fromIdx = i % testUsers.length;
      const toIdx = (i + 1) % testUsers.length;
      const amount = 500000000; // 0.5 tokens
      
      try {
        await testTransfer(testTokenAccounts[fromIdx], testTokenAccounts[toIdx], amount, testUsers[fromIdx], `0.5 tokens from User${fromIdx+1} to User${toIdx+1}`);
        operationCount++;
        
        if (operationCount % 10 === 0) {
          const currentSOL = await recordBalance();
          const totalSpent = (startBalance - (currentSOL * anchor.web3.LAMPORTS_PER_SOL)) / anchor.web3.LAMPORTS_PER_SOL;
          console.log(`  📈 Progress: ${operationCount}/100 operations | Spent: ${totalSpent.toFixed(6)} SOL`);
        }
      } catch (error) {
        console.log(`  ⚠️ Transfer operation ${i+1} failed: ${error.message.slice(0, 50)}...`);
        operationCount++;
      }
    }
    
    // AIRDROP OPERATIONS (10 operations)
    console.log("\n🪂 Testing Airdrop Operations (10 operations)...");
    for (let i = 0; i < 10; i++) {
      const userIdx = i % testUsers.length;
      
      try {
        await testAirdrop(mint, mintAuthority, testTokenAccounts[userIdx], `to User${userIdx+1}`);
        operationCount++;
      } catch (error) {
        console.log(`  ⚠️ Airdrop operation ${i+1} failed: ${error.message.slice(0, 50)}...`);
        operationCount++;
      }
    }
    
    // ADMIN CHANGE OPERATIONS (5 operations)
    console.log("\n👑 Testing Admin Change Operations (5 operations)...");
    for (let i = 0; i < 5; i++) {
      const newAdmin = testUsers[i % testUsers.length].publicKey;
      
      try {
        await testAdminChange(mintConfig, mint, newAdmin, `to User${(i % testUsers.length)+1}`);
        operationCount++;
      } catch (error) {
        console.log(`  ⚠️ Admin change operation ${i+1} failed: ${error.message.slice(0, 50)}...`);
        operationCount++;
      }
    }
    
    // BURN OPERATIONS (5 operations)
    console.log("\n🔥 Testing Burn Operations (5 operations)...");
    for (let i = 0; i < 5; i++) {
      const userIdx = i % testUsers.length;
      const amount = 100000000; // 0.1 tokens
      
      try {
        const tx = await program.methods
          .burnTokens(new anchor.BN(amount))
          .accounts({
            mint: mint,
            from: testTokenAccounts[userIdx],
            authority: testUsers[userIdx].publicKey,
            tokenProgram: TOKEN_PROGRAM_ID,
          })
          .signers([testUsers[userIdx]])
          .rpc();
          
        await waitAndRecord(`Burn: 0.1 tokens from User${userIdx+1}`, tx);
        operationCount++;
      } catch (error) {
        console.log(`  ⚠️ Burn operation ${i+1} failed: ${error.message.slice(0, 50)}...`);
        operationCount++;
      }
    }
    
    console.log("\n" + "=".repeat(60));
    console.log("📊 FINAL RESULTS");
    console.log("=".repeat(60));
    
    const finalBalance = await recordBalance();
    const actualSpentLamports = startBalance - (finalBalance * anchor.web3.LAMPORTS_PER_SOL);
    const actualSpentSOL = actualSpentLamports / anchor.web3.LAMPORTS_PER_SOL;
    
    // Add estimated deployment cost to total
    const totalWithDeploymentLamports = actualSpentLamports + estimatedDeploymentCost;
    const totalWithDeploymentSOL = totalWithDeploymentLamports / anchor.web3.LAMPORTS_PER_SOL;
    
    console.log(`\n💰 COST BREAKDOWN:`);
    console.log(`🏁 Final Balance: ${finalBalance.toFixed(6)} SOL`);
    console.log(`💸 Operations Cost: ${actualSpentSOL.toFixed(6)} SOL`);
    console.log(`🚀 Deployment Cost (est): 2.500000 SOL`);
    console.log(`💸 Total Cost (ops + deployment): ${totalWithDeploymentSOL.toFixed(6)} SOL`);
    console.log(`📊 Total Transactions: ${transactionCount}`);
    console.log(`⚡ Average Cost per Transaction: ${(actualSpentSOL / transactionCount).toFixed(8)} SOL`);
    
    console.log(`\n📈 OPERATION COSTS:`);
    for (const [operation, data] of Object.entries(operationCosts)) {
      const avgCost = data.total / data.count / anchor.web3.LAMPORTS_PER_SOL;
      const totalCost = data.total / anchor.web3.LAMPORTS_PER_SOL;
      console.log(`  ${operation}:`);
      console.log(`    Count: ${data.count}`);
      console.log(`    Total Cost: ${totalCost.toFixed(6)} SOL`);
      console.log(`    Average Cost: ${avgCost.toFixed(8)} SOL`);
    }
    
    console.log(`\n🌐 MAINNET ESTIMATES:`);
    console.log(`💰 For deployment + 100 operations: ~${totalWithDeploymentSOL.toFixed(6)} SOL`);
    console.log(`💰 For deployment + 1000 operations: ~${(totalWithDeploymentSOL * 10).toFixed(6)} SOL`);
    console.log(`💰 With 20% safety buffer: ~${(totalWithDeploymentSOL * 1.2).toFixed(6)} SOL`);
    
    console.log(`\n💵 USD ESTIMATES (deployment + 100 ops):`);
    console.log(`  At $20/SOL: ~$${(totalWithDeploymentSOL * 20).toFixed(2)} USD`);
    console.log(`  At $50/SOL: ~$${(totalWithDeploymentSOL * 50).toFixed(2)} USD`);
    console.log(`  At $100/SOL: ~$${(totalWithDeploymentSOL * 100).toFixed(2)} USD`);
    console.log(`  At $200/SOL: ~$${(totalWithDeploymentSOL * 200).toFixed(2)} USD`);
    
    console.log(`\n⚠️  NOTES:`);
    console.log(`  • Devnet and mainnet transaction costs are nearly identical`);
    console.log(`  • Mainnet may have ±10-20% variation due to network congestion`);
    console.log(`  • Deployment cost is estimated based on typical program sizes`);
    console.log(`  • Actual deployment cost depends on program size and network conditions`);
    
  } catch (error) {
    console.error("\n❌ Gas estimation failed:", error.message);
    console.error(error);
    process.exit(1);
  }
}

// Run the focused gas estimation
runFocusedGasEstimation()
  .then(() => {
    console.log("\n🚀 Focused gas estimation completed successfully!");
    process.exit(0);
  })
  .catch((error) => {
    console.error("\n💥 Gas estimation failed:", error);
    process.exit(1);
  });

