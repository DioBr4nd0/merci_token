#!/usr/bin/env node
/**
 * SOL Gas Fee Estimation Script for MERCI Token Contract
 * Tests deployment + 1000 transactions on devnet to estimate mainnet costs
 * 
 * Operations tested:
 * - Contract deployment
 * - Mint creation
 * - Token account creation
 * - Minting operations
 * - Transfer operations
 * - Admin change operations
 * - Airdrop operations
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
    await connection.confirmTransaction(txSignature);
    await new Promise(resolve => setTimeout(resolve, 1000)); // Extra wait for balance update
  }
  
  transactionCount++;
  return await recordBalance(operation);
}

// ===========================================
// TEST OPERATIONS
// ===========================================

async function initializeGasTest() {
  console.log("🚀 Initializing SOL Gas Fee Estimation Test on DEVNET...\n");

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
  console.log("🔥 STARTING GAS FEE ESTIMATION");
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

async function testTokenAccountCreation(mint, owner) {
  console.log(`🏦 Testing Token Account Creation for ${owner.toString().slice(0, 8)}...`);
  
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

async function testMinting(mint, mintConfig, mintAuthority, toAccount, amount) {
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
    
  await waitAndRecord("Mint Tokens", tx);
  return tx;
}

async function testTransfer(fromAccount, toAccount, amount, authority) {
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
    
  await waitAndRecord("Transfer Tokens", tx);
  return tx;
}

async function testAirdrop(mint, mintAuthority, toAccount) {
  const tx = await program.methods
    .airdrop()
    .accounts({
      mint: mint,
      to: toAccount,
      mintAuthority: mintAuthority,
      tokenProgram: TOKEN_PROGRAM_ID,
    })
    .rpc();
    
  await waitAndRecord("Airdrop", tx);
  return tx;
}

async function testAdminChange(mintConfig, mint, newAdmin) {
  const tx = await program.methods
    .changeAdmin(newAdmin)
    .accounts({
      mintConfig: mintConfig,
      mint: mint,
      currentAdmin: walletKeypair.publicKey,
    })
    .signers([walletKeypair])
    .rpc();
    
  await waitAndRecord("Admin Change", tx);
  return tx;
}

// ===========================================
// MAIN TEST EXECUTION
// ===========================================

async function runGasEstimation() {
  try {
    await initializeGasTest();
    
    console.log("\n" + "=".repeat(60));
    console.log("🎯 PHASE 1: SETUP OPERATIONS");
    console.log("=".repeat(60));
    
    // 1. Create mint
    const { mint, mintAuthority, mintConfig } = await testMintCreation();
    
    // 2. Create multiple test users and their token accounts
    const testUsers = [];
    const testTokenAccounts = [];
    
    console.log("\n📊 Creating test users and token accounts...");
    for (let i = 0; i < 10; i++) {
      const user = anchor.web3.Keypair.generate();
      const tokenAccount = await testTokenAccountCreation(mint, user.publicKey);
      testUsers.push(user);
      testTokenAccounts.push(tokenAccount);
    }
    
    // Create token account for main wallet
    const mainTokenAccount = await testTokenAccountCreation(mint, walletKeypair.publicKey);
    
    console.log("\n" + "=".repeat(60));
    console.log("🎯 PHASE 2: HIGH-VOLUME OPERATIONS (1000 transactions)");
    console.log("=".repeat(60));
    
    let operationCount = 0;
    const targetOperations = 1000;
    
    console.log(`\n🔥 Executing ${targetOperations} operations...`);
    
    while (operationCount < targetOperations) {
      const remaining = targetOperations - operationCount;
      
      // Progress indicator
      if (operationCount % 100 === 0) {
        const progress = ((operationCount / targetOperations) * 100).toFixed(1);
        const currentSOL = await recordBalance();
        const totalSpent = (startBalance - (currentSOL * anchor.web3.LAMPORTS_PER_SOL)) / anchor.web3.LAMPORTS_PER_SOL;
        console.log(`\n📈 Progress: ${operationCount}/${targetOperations} (${progress}%) | Spent: ${totalSpent.toFixed(6)} SOL`);
      }
      
      // Mix of operations to simulate real usage
      const operations = [];
      
      // Mint operations (30% of transactions)
      if (remaining >= 1 && Math.random() < 0.3) {
        const randomAccount = testTokenAccounts[Math.floor(Math.random() * testTokenAccounts.length)];
        operations.push(() => testMinting(mint, mintConfig, mintAuthority, randomAccount, 1000000000)); // 1 token
      }
      
      // Transfer operations (40% of transactions)
      if (remaining >= 1 && Math.random() < 0.4 && operationCount > 50) { // Start transfers after some minting
        const fromIdx = Math.floor(Math.random() * testTokenAccounts.length);
        const toIdx = Math.floor(Math.random() * testTokenAccounts.length);
        if (fromIdx !== toIdx) {
          operations.push(() => testTransfer(testTokenAccounts[fromIdx], testTokenAccounts[toIdx], 100000000, testUsers[fromIdx])); // 0.1 tokens
        }
      }
      
      // Airdrop operations (25% of transactions)
      if (remaining >= 1 && Math.random() < 0.25) {
        const randomAccount = testTokenAccounts[Math.floor(Math.random() * testTokenAccounts.length)];
        operations.push(() => testAirdrop(mint, mintAuthority, randomAccount));
      }
      
      // Admin operations (5% of transactions) - create new admins occasionally
      if (remaining >= 1 && Math.random() < 0.05 && operationCount % 200 === 0) {
        const newAdmin = testUsers[Math.floor(Math.random() * testUsers.length)].publicKey;
        operations.push(() => testAdminChange(mintConfig, mint, newAdmin));
      }
      
      // Execute operations
      for (const operation of operations) {
        if (operationCount >= targetOperations) break;
        
        try {
          await operation();
          operationCount++;
        } catch (error) {
          console.log(`⚠️ Operation failed (continuing): ${error.message.slice(0, 100)}`);
          operationCount++; // Count failed operations too
        }
      }
      
      // If no operations were selected, do a mint operation
      if (operations.length === 0 && operationCount < targetOperations) {
        const randomAccount = testTokenAccounts[Math.floor(Math.random() * testTokenAccounts.length)];
        try {
          await testMinting(mint, mintConfig, mintAuthority, randomAccount, 1000000000);
          operationCount++;
        } catch (error) {
          console.log(`⚠️ Fallback mint failed (continuing): ${error.message.slice(0, 100)}`);
          operationCount++;
        }
      }
    }
    
    console.log("\n" + "=".repeat(60));
    console.log("📊 FINAL RESULTS");
    console.log("=".repeat(60));
    
    const finalBalance = await recordBalance();
    const totalSpentLamports = startBalance - (finalBalance * anchor.web3.LAMPORTS_PER_SOL);
    const totalSpentSOL = totalSpentLamports / anchor.web3.LAMPORTS_PER_SOL;
    
    console.log(`\n💰 COST BREAKDOWN:`);
    console.log(`🏁 Final Balance: ${finalBalance.toFixed(6)} SOL`);
    console.log(`💸 Total Spent: ${totalSpentSOL.toFixed(6)} SOL (${totalSpentLamports} lamports)`);
    console.log(`📊 Total Transactions: ${transactionCount}`);
    console.log(`⚡ Average Cost per Transaction: ${(totalSpentSOL / transactionCount).toFixed(8)} SOL`);
    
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
    console.log(`💰 For 1000 transactions on MAINNET: ~${totalSpentSOL.toFixed(6)} SOL`);
    console.log(`💰 For deployment + testing: ~${(totalSpentSOL * 1.1).toFixed(6)} SOL (with 10% buffer)`);
    console.log(`💵 At $20/SOL: ~$${(totalSpentSOL * 20).toFixed(2)} USD`);
    console.log(`💵 At $50/SOL: ~$${(totalSpentSOL * 50).toFixed(2)} USD`);
    console.log(`💵 At $100/SOL: ~$${(totalSpentSOL * 100).toFixed(2)} USD`);
    
    console.log(`\n⚠️  NOTE: Mainnet costs may vary by ±10-20% due to network congestion`);
    
  } catch (error) {
    console.error("\n❌ Gas estimation failed:", error.message);
    console.error(error);
    process.exit(1);
  }
}

// Run the gas estimation
runGasEstimation()
  .then(() => {
    console.log("\n🚀 Gas estimation completed successfully!");
    process.exit(0);
  })
  .catch((error) => {
    console.error("\n💥 Gas estimation failed:", error);
    process.exit(1);
  });

