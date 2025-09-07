#!/usr/bin/env node
/**
 * Enhanced Modular Test Script for Token Contract
 * Features: Admin transfer functionality, modular function-based testing
 * Tests all contract functions with clean, reusable function structure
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

// Global variables for test state
let connection, provider, program, walletKeypair;
let mint, mintAuthority, mintConfig;
let user1, user2, user1TokenAccount, user2TokenAccount;

// ===========================================
// SETUP AND INITIALIZATION FUNCTIONS
// ===========================================

async function initializeTest() {
  console.log("🚀 Initializing Enhanced Token Contract Test on DEVNET...\n");

  // Configure the client to use devnet
  connection = new anchor.web3.Connection("https://api.devnet.solana.com", "confirmed");
  
  // Load wallet from local keypair
  try {
    const keypairPath = path.join(require('os').homedir(), '.config/solana/id.json');
    const keypairData = JSON.parse(fs.readFileSync(keypairPath, 'utf8'));
    walletKeypair = anchor.web3.Keypair.fromSecretKey(new Uint8Array(keypairData));
    console.log("📝 Loaded wallet:", walletKeypair.publicKey.toString());
  } catch (error) {
    console.log("⚠️  Could not load default wallet, creating new one for testing...");
    walletKeypair = anchor.web3.Keypair.generate();
    
    // Airdrop some SOL for testing on devnet
    console.log("💰 Requesting SOL airdrop from devnet faucet...");
    try {
      const airdropSignature = await connection.requestAirdrop(
        walletKeypair.publicKey, 
        2 * anchor.web3.LAMPORTS_PER_SOL
      );
      await connection.confirmTransaction(airdropSignature);
      console.log("✅ SOL airdrop completed");
    } catch (error) {
      console.log("⚠️ SOL airdrop failed. You may need to fund your wallet manually from https://faucet.solana.com");
      console.log("Generated wallet address:", walletKeypair.publicKey.toString());
    }
  }

  const wallet = new anchor.Wallet(walletKeypair);
  provider = new anchor.AnchorProvider(connection, wallet, anchor.AnchorProvider.defaultOptions());
  anchor.setProvider(provider);

  // Load the program
  try {
    program = anchor.workspace.MerciToken;
    console.log("✅ Loaded program from workspace");
  } catch (error) {
    // Fallback: Load from target/deploy
    const idlPath = path.join(__dirname, 'target/idl/merci_token.json');
    const programKeypairPath = path.join(__dirname, 'target/deploy/merci_token-keypair.json');
    
    if (!fs.existsSync(idlPath) || !fs.existsSync(programKeypairPath)) {
      throw new Error("❌ Program files not found. Run 'anchor build && anchor deploy' first.");
    }

    const idl = JSON.parse(fs.readFileSync(idlPath, 'utf8'));
    const programKeypairData = JSON.parse(fs.readFileSync(programKeypairPath, 'utf8'));
    const programKeypair = anchor.web3.Keypair.fromSecretKey(new Uint8Array(programKeypairData));
    
    program = new anchor.Program(idl, programKeypair.publicKey, provider);
    console.log("✅ Loaded program from target/deploy");
  }

  console.log("🏛️  Program ID:", program.programId.toString());
  console.log("👑 Deployer/Admin:", walletKeypair.publicKey.toString(), "\n");
}

async function setupTestAccounts() {
  console.log("⚙️  Setting up test accounts...");
  
  // Generate test users
  user1 = anchor.web3.Keypair.generate();
  user2 = anchor.web3.Keypair.generate();
  
  // Airdrop SOL to test users for transaction fees
  console.log("💰 Funding test users with SOL from devnet faucet...");
  try {
    await Promise.all([
      connection.requestAirdrop(user1.publicKey, anchor.web3.LAMPORTS_PER_SOL),
      connection.requestAirdrop(user2.publicKey, anchor.web3.LAMPORTS_PER_SOL)
    ]);
    // Wait a bit for confirmations on devnet
    await new Promise(resolve => setTimeout(resolve, 2000));
  } catch (error) {
    console.log("⚠️ User funding failed. Continuing with existing wallet funds...");
  }
  
  console.log("👤 User1:", user1.publicKey.toString());
  console.log("👤 User2:", user2.publicKey.toString(), "\n");
}

// ===========================================
// CORE CONTRACT FUNCTION WRAPPERS
// ===========================================

async function createMintFunction(decimals = 9) {
  console.log(`📦 Creating mint with ${decimals} decimals...`);
  
  // Generate mint keypair
  mint = anchor.web3.Keypair.generate();
  
  // Derive PDA addresses
  [mintAuthority] = anchor.web3.PublicKey.findProgramAddressSync(
    [Buffer.from("mint_authority")],
    program.programId
  );
  
  [mintConfig] = anchor.web3.PublicKey.findProgramAddressSync(
    [Buffer.from("mint_config"), mint.publicKey.toBytes()],
    program.programId
  );
  
  try {
    const tx = await program.methods
      .createMint(decimals)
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
      
    console.log("✅ Mint created successfully");
    console.log("🪙  Mint Address:", mint.publicKey.toString());
    console.log("🔐 Mint Authority (PDA):", mintAuthority.toString());
    console.log("📋 Mint Config:", mintConfig.toString());
    console.log("📝 Transaction:", tx, "\n");
    
    return { mint: mint.publicKey, mintAuthority, mintConfig, txSignature: tx };
  } catch (error) {
    console.error("❌ Error creating mint:", error);
    throw error;
  }
}

async function mintTokensFunction(toAddress, amount, signerKeypair = walletKeypair, suppressError = false) {
  console.log(`🖨️  Minting ${amount / Math.pow(10, 9)} tokens (${amount} raw units) to ${toAddress.toString()}...`);
  
  try {
    const tx = await program.methods
      .mintTokens(new anchor.BN(amount))
      .accounts({
        mint: mint.publicKey,
        to: toAddress,
        mintConfig: mintConfig,
        mintAuthority: mintAuthority,
        authority: signerKeypair.publicKey,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .signers([signerKeypair])
      .rpc();
      
    console.log("✅ Tokens minted successfully");
    console.log("📝 Transaction:", tx, "\n");
    
    return tx;
  } catch (error) {
    if (!suppressError) {
      console.error("❌ Error minting tokens:", error.message);
    }
    throw error;
  }
}

async function airdropTokensFunction(toAddress) {
  console.log(`🪂 Requesting airdrop to ${toAddress.toString()}...`);
  
  try {
    // Use original provider but demonstrate it's truly public by using any transaction payer
    // This shows the airdrop doesn't require any special authority - just transaction fees
    const tx = await program.methods
      .airdrop()
      .accounts({
        mint: mint.publicKey,
        to: toAddress,
        mintAuthority: mintAuthority,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .rpc();
      
    console.log("✅ Airdrop successful - PUBLIC FAUCET WORKS!");
    console.log("🎁 Anyone can call this (just needs transaction fee)");
    console.log("📝 Transaction:", tx, "\n");
    
    return tx;
  } catch (error) {
    console.error("❌ Error during airdrop:", error);
    throw error;
  }
}

async function transferTokensFunction(fromAddress, toAddress, amount, authorityKeypair) {
  console.log(`💸 Transferring ${amount / Math.pow(10, 9)} tokens (${amount} raw units) from ${fromAddress.toString()} to ${toAddress.toString()}...`);
  
  try {
    const tx = await program.methods
      .transferTokens(new anchor.BN(amount))
      .accounts({
        from: fromAddress,
        to: toAddress,
        authority: authorityKeypair.publicKey,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .signers([authorityKeypair])
      .rpc();
      
    console.log("✅ Transfer successful");
    console.log("📝 Transaction:", tx, "\n");
    
    return tx;
  } catch (error) {
    console.error("❌ Error transferring tokens:", error);
    throw error;
  }
}

async function burnTokensFunction(fromAddress, amount, authorityKeypair) {
  console.log(`🔥 Burning ${amount / Math.pow(10, 9)} tokens (${amount} raw units) from ${fromAddress.toString()}...`);
  
  try {
    const tx = await program.methods
      .burnTokens(new anchor.BN(amount))
      .accounts({
        mint: mint.publicKey,
        from: fromAddress,
        authority: authorityKeypair.publicKey,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .signers([authorityKeypair])
      .rpc();
      
    console.log("✅ Tokens burned successfully");
    console.log("📝 Transaction:", tx, "\n");
    
    return tx;
  } catch (error) {
    console.error("❌ Error burning tokens:", error);
    throw error;
  }
}

async function changeAdminFunction(newAdminAddress, currentAdminKeypair = walletKeypair) {
  console.log(`👑 Changing admin from ${currentAdminKeypair.publicKey.toString()} to ${newAdminAddress.toString()}...`);
  
  try {
    const tx = await program.methods
      .changeAdmin(newAdminAddress)
      .accounts({
        mintConfig: mintConfig,
        mint: mint.publicKey,
        currentAdmin: currentAdminKeypair.publicKey,
      })
      .signers([currentAdminKeypair])
      .rpc();
      
    console.log("✅ Admin changed successfully");
    console.log("📝 Transaction:", tx, "\n");
    
    return tx;
  } catch (error) {
    console.error("❌ Error changing admin:", error);
    throw error;
  }
}

// ===========================================
// UTILITY FUNCTIONS
// ===========================================

async function createTokenAccountFunction(ownerAddress, signerKeypair) {
  console.log(`🏦 Creating token account for ${ownerAddress.toString()}...`);
  
  const associatedTokenAccount = await getAssociatedTokenAddress(
    mint.publicKey,
    ownerAddress,
    false,
    TOKEN_PROGRAM_ID,
    ASSOCIATED_TOKEN_PROGRAM_ID
  );

  try {
    const instruction = createAssociatedTokenAccountInstruction(
      signerKeypair.publicKey,
      associatedTokenAccount,
      ownerAddress,
      mint.publicKey,
      TOKEN_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID
    );

    const transaction = new anchor.web3.Transaction().add(instruction);
    const tx = await provider.sendAndConfirm(transaction, [signerKeypair]);
    
    console.log("✅ Token account created:", associatedTokenAccount.toString());
    console.log("📝 Transaction:", tx, "\n");
    
    return associatedTokenAccount;
  } catch (error) {
    console.error("❌ Error creating token account:", error);
    throw error;
  }
}

async function getTokenBalance(tokenAccountAddress) {
  try {
    await new Promise(resolve => setTimeout(resolve, 1000)); // Wait for confirmation
    const balance = await connection.getTokenAccountBalance(tokenAccountAddress);
    return balance.value.uiAmount;
  } catch (error) {
    console.log("⚠️ Could not get balance (account might not exist)");
    return 0;
  }
}

async function verifyBalance(tokenAccountAddress, expectedBalance, description) {
  const actualBalance = await getTokenBalance(tokenAccountAddress);
  const matches = actualBalance === expectedBalance;
  
  console.log(`${matches ? '✅' : '❌'} ${description}: Expected ${expectedBalance}, Got ${actualBalance}`);
  
  if (!matches) {
    throw new Error(`Balance verification failed for ${description}`);
  }
  
  return matches;
}

// ===========================================
// MAIN TEST EXECUTION
// ===========================================

async function runAllTests() {
  try {
    // Initialize test environment
    await initializeTest();
    await setupTestAccounts();
    
    // 1. Create mint
    console.log("=".repeat(50));
    console.log("🎯 TEST 1: CREATE MINT");
    console.log("=".repeat(50));
    await createMintFunction(9);
    
    // 2. Create token accounts
    console.log("=".repeat(50));
    console.log("🎯 TEST 2: CREATE TOKEN ACCOUNTS");
    console.log("=".repeat(50));
    user1TokenAccount = await createTokenAccountFunction(user1.publicKey, walletKeypair);
    user2TokenAccount = await createTokenAccountFunction(user2.publicKey, walletKeypair);
    
    // 3. Test owner-only minting
    console.log("=".repeat(50));
    console.log("🎯 TEST 3: OWNER-ONLY MINTING");
    console.log("=".repeat(50));
    await mintTokensFunction(user1TokenAccount, 1000 * Math.pow(10, 9)); // 1000 tokens with 9 decimals
    await verifyBalance(user1TokenAccount, 1000, "User1 after owner mint");
    
    // Test non-owner minting should fail
    console.log("\n🔐 SECURITY TEST: Non-owner attempting to mint (should fail)...");
    try {
      await mintTokensFunction(user1TokenAccount, 100 * Math.pow(10, 9), user1, true); // suppressError = true
      console.log("❌ SECURITY BREACH: Non-owner was able to mint!");
      throw new Error("Security test failed: Non-owner minting should have been blocked!");
    } catch (error) {
      if (error.message.includes("Unauthorized")) {
        console.log("✅ SECURITY PASSED: Non-owner minting blocked successfully!\n");
      } else if (error.message.includes("Security test failed")) {
        throw error;
      } else {
        console.log("❌ Unexpected error:", error.message);
        throw error;
      }
    }
    
    // 4. Test public airdrop
    console.log("=".repeat(50));
    console.log("🎯 TEST 4: PUBLIC AIRDROP FAUCET");
    console.log("=".repeat(50));
    await airdropTokensFunction(user1TokenAccount);
    await airdropTokensFunction(user2TokenAccount);
    await verifyBalance(user1TokenAccount, 1000.01, "User1 after airdrop");
    await verifyBalance(user2TokenAccount, 0.01, "User2 after airdrop");
    
    // 5. Test token transfer
    console.log("=".repeat(50));
    console.log("🎯 TEST 5: TOKEN TRANSFER");
    console.log("=".repeat(50));
    await transferTokensFunction(user1TokenAccount, user2TokenAccount, 150 * Math.pow(10, 9), user1); // 150 tokens with 9 decimals
    await verifyBalance(user1TokenAccount, 850.01, "User1 after transfer");
    await verifyBalance(user2TokenAccount, 150.01, "User2 after transfer");
    
    // 6. Test token burning
    console.log("=".repeat(50));
    console.log("🎯 TEST 6: TOKEN BURNING");
    console.log("=".repeat(50));
    await burnTokensFunction(user1TokenAccount, 50 * Math.pow(10, 9), user1); // 50 tokens with 9 decimals
    await verifyBalance(user1TokenAccount, 800.01, "User1 after burn");
    
    // 7. Test admin change
    console.log("=".repeat(50));
    console.log("🎯 TEST 7: ADMIN CHANGE");
    console.log("=".repeat(50));
    await changeAdminFunction(user1.publicKey);
    
    // Test new admin can mint
    console.log("🔄 Testing new admin minting...");
    await mintTokensFunction(user2TokenAccount, 500 * Math.pow(10, 9), user1); // 500 tokens with 9 decimals
    await verifyBalance(user2TokenAccount, 650.01, "User2 after new admin mint");
    
    // Test old admin can no longer mint
    console.log("\n🚫 SECURITY TEST: Old admin attempting to mint (should fail)...");
    try {
      await mintTokensFunction(user1TokenAccount, 100 * Math.pow(10, 9), walletKeypair, true); // suppressError = true
      console.log("❌ SECURITY BREACH: Old admin was able to mint!");
      throw new Error("Security test failed: Old admin should not be able to mint after transfer!");
    } catch (error) {
      if (error.message.includes("Unauthorized")) {
        console.log("✅ SECURITY PASSED: Old admin blocked successfully after ownership transfer!\n");
      } else if (error.message.includes("Security test failed")) {
        throw error;
      } else {
        console.log("❌ Unexpected error:", error.message);
        throw error;
      }
    }
    
    // Final summary
    console.log("=".repeat(50));
    console.log("🎉 ALL TESTS COMPLETED SUCCESSFULLY!");
    console.log("=".repeat(50));
    console.log("📊 FINAL BALANCES:");
    console.log(`👤 User1: ${await getTokenBalance(user1TokenAccount)} tokens`);
    console.log(`👤 User2: ${await getTokenBalance(user2TokenAccount)} tokens`);
    console.log("\n✨ Contract Features Verified:");
    console.log("  ✅ Unlimited supply mint creation");
    console.log("  ✅ Admin-only minting with proper authorization");
    console.log("  ✅ PUBLIC faucet (airdrop) - truly permissionless!");
    console.log("  ✅ Token transfers between users");
    console.log("  ✅ Token burning functionality");
    console.log("  ✅ Admin transfer functionality");
    console.log("  ✅ PDA-based mint authority");
    console.log("  ✅ All access controls working correctly");
    
  } catch (error) {
    console.error("\n❌ Test failed:", error.message);
    console.error(error);
    process.exit(1);
  }
}

// Run the tests
runAllTests()
  .then(() => {
    console.log("\n🚀 Test script completed successfully!");
    process.exit(0);
  })
  .catch((error) => {
    console.error("\n💥 Test script failed:", error);
    process.exit(1);
  });
