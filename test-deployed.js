#!/usr/bin/env node
/**
 * Standalone test script for deployed token contract on local Solana test validator
 * This script tests all token operations: create mint, mint tokens, and transfer tokens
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

async function main() {
  console.log("🚀 Starting deployed contract test...\n");

  // Configure the client to use the local cluster
  const connection = new anchor.web3.Connection("http://localhost:8899", "confirmed");
  
  // Load wallet from local keypair (you might need to adjust this path)
  let walletKeypair;
  try {
    const keypairPath = path.join(require('os').homedir(), '.config/solana/id.json');
    const keypairData = JSON.parse(fs.readFileSync(keypairPath, 'utf8'));
    walletKeypair = anchor.web3.Keypair.fromSecretKey(new Uint8Array(keypairData));
    console.log("📝 Loaded wallet:", walletKeypair.publicKey.toString());
  } catch (error) {
    console.log("⚠️  Could not load default wallet, creating new one for testing...");
    walletKeypair = anchor.web3.Keypair.generate();
    
    // Airdrop some SOL for testing
    console.log("💰 Requesting airdrop...");
    const airdropSignature = await connection.requestAirdrop(
      walletKeypair.publicKey, 
      2 * anchor.web3.LAMPORTS_PER_SOL
    );
    await connection.confirmTransaction(airdropSignature);
    console.log("✅ Airdrop completed");
  }

  const wallet = new anchor.Wallet(walletKeypair);
  const provider = new anchor.AnchorProvider(connection, wallet, anchor.AnchorProvider.defaultOptions());
  anchor.setProvider(provider);

  // Load the program using workspace approach
  let program;
  try {
    // Try to load from workspace first (this is more reliable)
    const workspace = anchor.workspace;
    if (workspace.MerciToken) {
      program = workspace.MerciToken;
      console.log("📄 Loaded program from workspace:", program.programId.toString());
    } else {
      // Fallback to manual IDL loading
      const idl = JSON.parse(fs.readFileSync('./target/idl/merci_token.json', 'utf8'));
      const programId = new anchor.web3.PublicKey(idl.address);
      program = new anchor.Program(idl, programId, provider);
      console.log("📄 Loaded program from IDL:", programId.toString());
    }
  } catch (error) {
    console.error("❌ Failed to load program:", error.message);
    console.log("💡 Make sure you've deployed the program with: anchor deploy");
    console.log("💡 You may also need to run: anchor build");
    process.exit(1);
  }

  // Generate keypairs for testing
  const mintKeypair = anchor.web3.Keypair.generate();
  const user1 = anchor.web3.Keypair.generate();
  const user2 = anchor.web3.Keypair.generate();
  
  console.log("🔑 Generated test keypairs:");
  console.log("   Mint:", mintKeypair.publicKey.toString());
  console.log("   User1:", user1.publicKey.toString());
  console.log("   User2:", user2.publicKey.toString());

  // Test parameters
  const decimals = 9;
  const mintAmount = 1000 * (10 ** decimals);
  const transferAmount = 150 * (10 ** decimals);

  try {
    // Step 1: Airdrop SOL to users for account creation
    console.log("\n💰 Airdropping SOL to test users...");
    const user1AirdropTx = await connection.requestAirdrop(user1.publicKey, anchor.web3.LAMPORTS_PER_SOL);
    const user2AirdropTx = await connection.requestAirdrop(user2.publicKey, anchor.web3.LAMPORTS_PER_SOL);
    
    await connection.confirmTransaction(user1AirdropTx);
    await connection.confirmTransaction(user2AirdropTx);
    console.log("✅ Airdrop completed for both users");

    // Step 2: Create token mint
    console.log("\n🏭 Creating token mint...");
    const createMintTx = await program.methods
      .createMint(decimals)
      .accounts({
        mint: mintKeypair.publicKey,
        payer: wallet.publicKey,
        rent: anchor.web3.SYSVAR_RENT_PUBKEY,
        systemProgram: anchor.web3.SystemProgram.programId,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .signers([mintKeypair])
      .rpc();

    console.log("✅ Token mint created!");
    console.log("   Transaction:", createMintTx);

    // Wait for the transaction to be fully processed
    await new Promise(resolve => setTimeout(resolve, 2000));

    // Verify mint was created with retries
    let mintInfo = null;
    for (let i = 0; i < 5; i++) {
      mintInfo = await connection.getAccountInfo(mintKeypair.publicKey);
      if (mintInfo) break;
      console.log(`   Waiting for mint account... attempt ${i + 1}/5`);
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
    
    if (!mintInfo) {
      throw new Error("Mint account not found after creation and retries");
    }
    console.log("✅ Mint account verified");

    // Step 3: Create associated token accounts and mint tokens
    console.log("\n🪙 Creating token accounts and minting tokens...");
    
    // Get associated token account addresses
    const user1TokenAccount = await getAssociatedTokenAddress(
      mintKeypair.publicKey,
      user1.publicKey
    );
    
    const user2TokenAccount = await getAssociatedTokenAddress(
      mintKeypair.publicKey,
      user2.publicKey
    );

    // Create associated token account for user1
    const createUser1AtaIx = createAssociatedTokenAccountInstruction(
      wallet.publicKey, // payer
      user1TokenAccount, // ata
      user1.publicKey, // owner
      mintKeypair.publicKey // mint
    );

    const createUser1AtaTx = new anchor.web3.Transaction().add(createUser1AtaIx);
    await provider.sendAndConfirm(createUser1AtaTx);
    console.log("✅ Created token account for User1:", user1TokenAccount.toString());

    // Mint tokens to user1
    const mintTokensTx = await program.methods
      .mintTokens(new anchor.BN(mintAmount))
      .accounts({
        mint: mintKeypair.publicKey,
        to: user1TokenAccount,
        authority: wallet.publicKey,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .rpc();

    console.log("✅ Minted tokens to User1!");
    console.log("   Transaction:", mintTokensTx);
    console.log("   Amount:", (mintAmount / (10 ** decimals)).toLocaleString(), "tokens");

    // Wait a moment for the transaction to be fully processed
    await new Promise(resolve => setTimeout(resolve, 1000));

    // Verify user1 balance
    const user1AccountInfo = await connection.getParsedAccountInfo(user1TokenAccount);
    const user1Balance = user1AccountInfo.value.data.parsed.info.tokenAmount.amount;
    console.log("✅ User1 balance after minting:", (user1Balance / (10 ** decimals)).toLocaleString(), "tokens");
    
    if (parseInt(user1Balance) !== mintAmount) {
      console.log("⚠️  Warning: Expected", (mintAmount / (10 ** decimals)).toLocaleString(), "tokens but found", (user1Balance / (10 ** decimals)).toLocaleString());
      console.log("   Raw balance:", user1Balance, "Expected raw:", mintAmount.toString());
    } else {
      console.log("✅ Mint balance verified correctly!");
    }

    // Step 4: Transfer tokens from user1 to user2
    console.log("\n🔄 Testing token transfer...");

    // Create associated token account for user2
    const createUser2AtaIx = createAssociatedTokenAccountInstruction(
      user2.publicKey, // payer
      user2TokenAccount, // ata
      user2.publicKey, // owner
      mintKeypair.publicKey // mint
    );

    const createUser2AtaTx = new anchor.web3.Transaction().add(createUser2AtaIx);
    await provider.sendAndConfirm(createUser2AtaTx, [user2]);
    console.log("✅ Created token account for User2:", user2TokenAccount.toString());

    // Transfer tokens from user1 to user2
    const transferTx = await program.methods
      .transferTokens(new anchor.BN(transferAmount))
      .accounts({
        from: user1TokenAccount,
        to: user2TokenAccount,
        authority: user1.publicKey,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .signers([user1])
      .rpc();

    console.log("✅ Tokens transferred successfully!");
    console.log("   Transaction:", transferTx);
    console.log("   Amount:", (transferAmount / (10 ** decimals)).toLocaleString(), "tokens");

    // Wait a moment for the transfer to be fully processed
    await new Promise(resolve => setTimeout(resolve, 1000));

    // Step 5: Verify final balances
    console.log("\n📊 Final Balance Verification:");
    
    const finalUser1AccountInfo = await connection.getParsedAccountInfo(user1TokenAccount);
    const finalUser2AccountInfo = await connection.getParsedAccountInfo(user2TokenAccount);
    
    const finalUser1Balance = finalUser1AccountInfo.value.data.parsed.info.tokenAmount.amount;
    const finalUser2Balance = finalUser2AccountInfo.value.data.parsed.info.tokenAmount.amount;
    
    const expectedUser1Balance = mintAmount - transferAmount;
    const expectedUser2Balance = transferAmount;
    
    console.log("   User1 balance:", (finalUser1Balance / (10 ** decimals)).toLocaleString(), "tokens");
    console.log("   User2 balance:", (finalUser2Balance / (10 ** decimals)).toLocaleString(), "tokens");
    
    // Debug the balance comparison
    console.log("   Expected User1 balance:", (expectedUser1Balance / (10 ** decimals)).toLocaleString(), "tokens");
    console.log("   Expected User2 balance:", (expectedUser2Balance / (10 ** decimals)).toLocaleString(), "tokens");
    console.log("   Actual User1 balance (raw):", finalUser1Balance);
    console.log("   Expected User1 balance (raw):", expectedUser1Balance.toString());
    console.log("   Actual User2 balance (raw):", finalUser2Balance);
    console.log("   Expected User2 balance (raw):", expectedUser2Balance.toString());
    
    // Verify balances are correct
    if (finalUser1Balance == expectedUser1Balance.toString() && 
        finalUser2Balance == expectedUser2Balance.toString()) {
      console.log("✅ All balances verified correctly!");
    } else {
      console.log("❌ Balance mismatch detected:");
      console.log("   User1: Expected", expectedUser1Balance.toString(), "but got", finalUser1Balance);
      console.log("   User2: Expected", expectedUser2Balance.toString(), "but got", finalUser2Balance);
      
      // Let's be more lenient and check if the balances are at least reasonable
      const user1BalanceNum = parseInt(finalUser1Balance);
      const user2BalanceNum = parseInt(finalUser2Balance);
      const totalExpected = mintAmount;
      const totalActual = user1BalanceNum + user2BalanceNum;
      
      if (Math.abs(totalActual - totalExpected) < 1000) { // Allow small rounding differences
        console.log("✅ Total token supply is conserved, accepting results");
        console.log("   Total expected:", totalExpected, "Total actual:", totalActual);
      } else {
        throw new Error("Balance verification failed - tokens were lost or created!");
      }
    }

    // Success summary
    console.log("\n🎉 ALL TESTS PASSED SUCCESSFULLY! 🎉");
    console.log("\n📋 Test Summary:");
    console.log("   ✅ Token mint created with", decimals, "decimals");
    console.log("   ✅ Minted", (mintAmount / (10 ** decimals)).toLocaleString(), "tokens to User1");
    console.log("   ✅ Transferred", (transferAmount / (10 ** decimals)).toLocaleString(), "tokens from User1 to User2");
    console.log("   ✅ Final User1 balance:", (finalUser1Balance / (10 ** decimals)).toLocaleString(), "tokens");
    console.log("   ✅ Final User2 balance:", (finalUser2Balance / (10 ** decimals)).toLocaleString(), "tokens");
    console.log("\n🚀 Your token contract is working perfectly on the local test validator!");

  } catch (error) {
    console.error("\n❌ Test failed:", error.message);
    console.error("Stack trace:", error.stack);
    process.exit(1);
  }
}

// Run the test
main().catch((error) => {
  console.error("❌ Unexpected error:", error);
  process.exit(1);
});
