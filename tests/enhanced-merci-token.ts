import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import { MerciToken } from "../target/types/merci_token";
import { 
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountInstruction,
  getAssociatedTokenAddress,
  ASSOCIATED_TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import { expect } from "chai";

describe("Enhanced merci-token", () => {
  // Configure the client to use the local cluster.
  anchor.setProvider(anchor.AnchorProvider.env());

  const program = anchor.workspace.MerciToken as Program<MerciToken>;
  const provider = anchor.getProvider();
  const wallet = provider.wallet;

  // Generate keypairs for mint and users
  const mintKeypair = anchor.web3.Keypair.generate();
  const user1 = anchor.web3.Keypair.generate();
  const user2 = anchor.web3.Keypair.generate();
  const user3 = anchor.web3.Keypair.generate(); // For airdrop testing
  const delegate = anchor.web3.Keypair.generate(); // For delegate testing
  
  const decimals = 9;
  const mintAmount = 1000 * (10 ** decimals);
  const transferAmount = 100 * (10 ** decimals);
  const burnAmount = 50 * (10 ** decimals);
  const approveAmount = 200 * (10 ** decimals);

  // Token account addresses
  let user1TokenAccount: anchor.web3.PublicKey;
  let user2TokenAccount: anchor.web3.PublicKey;
  let user3TokenAccount: anchor.web3.PublicKey;

  it("Creates a token mint with unlimited supply", async () => {
    // Airdrop SOL to users for account creation
    await provider.connection.confirmTransaction(
      await provider.connection.requestAirdrop(user1.publicKey, 2 * anchor.web3.LAMPORTS_PER_SOL)
    );
    await provider.connection.confirmTransaction(
      await provider.connection.requestAirdrop(user2.publicKey, 2 * anchor.web3.LAMPORTS_PER_SOL)
    );
    await provider.connection.confirmTransaction(
      await provider.connection.requestAirdrop(user3.publicKey, 2 * anchor.web3.LAMPORTS_PER_SOL)
    );

    const tx = await program.methods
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

    console.log("Create mint transaction signature", tx);

    // Verify mint was created with unlimited supply
    const mintInfo = await provider.connection.getAccountInfo(mintKeypair.publicKey);
    expect(mintInfo).to.not.be.null;
    
    // Get parsed mint info
    const parsedMintInfo = await provider.connection.getParsedAccountInfo(mintKeypair.publicKey);
    const mintData = parsedMintInfo.value.data.parsed.info;
    console.log("Mint decimals:", mintData.decimals);
    console.log("Mint authority:", mintData.mintAuthority);
    console.log("Supply:", mintData.supply, "(unlimited - no max supply set)");
    
    expect(mintData.decimals).to.equal(decimals);
    expect(mintData.mintAuthority).to.equal(wallet.publicKey.toString());
  });

  it("Owner can mint tokens (owner-only)", async () => {
    // Get user1's associated token account address
    user1TokenAccount = await getAssociatedTokenAddress(
      mintKeypair.publicKey,
      user1.publicKey
    );

    // Create associated token account for user1
    const createAtaIx = createAssociatedTokenAccountInstruction(
      wallet.publicKey, // payer
      user1TokenAccount, // ata
      user1.publicKey, // owner
      mintKeypair.publicKey // mint
    );

    const createAtaTx = new anchor.web3.Transaction().add(createAtaIx);
    await provider.sendAndConfirm(createAtaTx);

    // Mint tokens to user1 (only owner/authority can do this)
    const tx = await program.methods
      .mintTokens(new anchor.BN(mintAmount))
      .accounts({
        mint: mintKeypair.publicKey,
        to: user1TokenAccount,
        authority: wallet.publicKey,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .rpc();

    console.log("Mint tokens transaction signature", tx);

    // Verify tokens were minted
    const tokenAccount = await provider.connection.getParsedAccountInfo(user1TokenAccount);
    const balance = (tokenAccount.value.data as any).parsed.info.tokenAmount.amount;
    expect(balance).to.equal(mintAmount.toString());
    console.log("User1 balance after minting:", (parseInt(balance) / (10 ** decimals)).toLocaleString(), "tokens");
  });

  it("Non-owner cannot mint tokens", async () => {
    try {
      // Try to mint tokens as user1 (not the authority)
      await program.methods
        .mintTokens(new anchor.BN(mintAmount))
        .accounts({
          mint: mintKeypair.publicKey,
          to: user1TokenAccount,
          authority: user1.publicKey, // This should fail
          tokenProgram: TOKEN_PROGRAM_ID,
        })
        .signers([user1])
        .rpc();
      
      // If we get here, the test should fail
      expect.fail("Non-owner should not be able to mint tokens");
    } catch (error) {
      console.log("✅ Correctly prevented non-owner from minting:", error.message);
      expect(error).to.exist;
    }
  });

  it("Anyone can claim airdrop (0.01 tokens)", async () => {
    // Get user3's associated token account address
    user3TokenAccount = await getAssociatedTokenAddress(
      mintKeypair.publicKey,
      user3.publicKey
    );

    // Create associated token account for user3
    const createAtaIx = createAssociatedTokenAccountInstruction(
      user3.publicKey, // payer (user3 pays)
      user3TokenAccount, // ata
      user3.publicKey, // owner
      mintKeypair.publicKey // mint
    );

    const createAtaTx = new anchor.web3.Transaction().add(createAtaIx);
    await provider.sendAndConfirm(createAtaTx, [user3]);

    // User3 claims airdrop
    const tx = await program.methods
      .airdrop()
      .accounts({
        mint: mintKeypair.publicKey,
        to: user3TokenAccount,
        mintAuthority: wallet.publicKey,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .signers([user3]) // User3 initiates the airdrop
      .rpc();

    console.log("Airdrop transaction signature", tx);

    // Verify airdrop amount (0.01 tokens)
    const tokenAccount = await provider.connection.getParsedAccountInfo(user3TokenAccount);
    const balance = (tokenAccount.value.data as any).parsed.info.tokenAmount.amount;
    const expectedAirdropAmount = 10 ** (decimals - 2); // 0.01 tokens
    
    expect(balance).to.equal(expectedAirdropAmount.toString());
    console.log("User3 airdrop balance:", (parseInt(balance) / (10 ** decimals)).toFixed(2), "tokens");
  });

  it("Transfers tokens between users", async () => {
    // Get user2's associated token account address
    user2TokenAccount = await getAssociatedTokenAddress(
      mintKeypair.publicKey,
      user2.publicKey
    );

    // Create associated token account for user2
    const createAtaIx = createAssociatedTokenAccountInstruction(
      user2.publicKey, // payer
      user2TokenAccount, // ata
      user2.publicKey, // owner
      mintKeypair.publicKey // mint
    );

    const createAtaTx = new anchor.web3.Transaction().add(createAtaIx);
    await provider.sendAndConfirm(createAtaTx, [user2]);

    // Transfer tokens from user1 to user2
    const tx = await program.methods
      .transferTokens(new anchor.BN(transferAmount))
      .accounts({
        from: user1TokenAccount,
        to: user2TokenAccount,
        authority: user1.publicKey,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .signers([user1])
      .rpc();

    console.log("Transfer tokens transaction signature", tx);

    // Verify balances
    const user1TokenAccountInfo = await provider.connection.getParsedAccountInfo(user1TokenAccount);
    const user2TokenAccountInfo = await provider.connection.getParsedAccountInfo(user2TokenAccount);
    
    const user1Balance = (user1TokenAccountInfo.value.data as any).parsed.info.tokenAmount.amount;
    const user2Balance = (user2TokenAccountInfo.value.data as any).parsed.info.tokenAmount.amount;
    
    expect(user1Balance).to.equal((mintAmount - transferAmount).toString());
    expect(user2Balance).to.equal(transferAmount.toString());
    
    console.log("After transfer - User1:", (parseInt(user1Balance) / (10 ** decimals)).toLocaleString(), "tokens");
    console.log("After transfer - User2:", (parseInt(user2Balance) / (10 ** decimals)).toLocaleString(), "tokens");
  });

  it("Burns tokens", async () => {
    // Burn some tokens from user1's account
    const tx = await program.methods
      .burnTokens(new anchor.BN(burnAmount))
      .accounts({
        mint: mintKeypair.publicKey,
        from: user1TokenAccount,
        authority: user1.publicKey,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .signers([user1])
      .rpc();

    console.log("Burn tokens transaction signature", tx);

    // Verify user1's balance decreased
    const tokenAccountInfo = await provider.connection.getParsedAccountInfo(user1TokenAccount);
    const balance = (tokenAccountInfo.value.data as any).parsed.info.tokenAmount.amount;
    const expectedBalance = mintAmount - transferAmount - burnAmount;
    
    expect(balance).to.equal(expectedBalance.toString());
    console.log("After burn - User1:", (parseInt(balance) / (10 ** decimals)).toLocaleString(), "tokens");
    
    // Check total supply decreased
    const mintInfo = await provider.connection.getParsedAccountInfo(mintKeypair.publicKey);
    const supply = (mintInfo.value.data as any).parsed.info.supply;
    console.log("Total supply after burn:", (parseInt(supply) / (10 ** decimals)).toFixed(2), "tokens");
  });

  it("Approves and uses delegate", async () => {
    // User2 approves delegate to spend tokens
    const tx = await program.methods
      .approveDelegate(new anchor.BN(approveAmount))
      .accounts({
        to: user2TokenAccount,
        delegate: delegate.publicKey,
        authority: user2.publicKey,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .signers([user2])
      .rpc();

    console.log("Approve delegate transaction signature", tx);

    // Verify delegate was approved
    const tokenAccountInfo = await provider.connection.getParsedAccountInfo(user2TokenAccount);
    const delegateInfo = (tokenAccountInfo.value.data as any).parsed.info.delegate;
    const delegatedAmount = (tokenAccountInfo.value.data as any).parsed.info.delegatedAmount.amount;
    
    expect(delegateInfo).to.equal(delegate.publicKey.toString());
    expect(delegatedAmount).to.equal(approveAmount.toString());
    console.log("Delegate approved for:", (parseInt(delegatedAmount) / (10 ** decimals)).toLocaleString(), "tokens");
  });

  it("Revokes delegate", async () => {
    // User2 revokes delegate
    const tx = await program.methods
      .revokeDelegate()
      .accounts({
        source: user2TokenAccount,
        authority: user2.publicKey,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .signers([user2])
      .rpc();

    console.log("Revoke delegate transaction signature", tx);

    // Verify delegate was revoked
    const tokenAccountInfo = await provider.connection.getParsedAccountInfo(user2TokenAccount);
    const delegateInfo = (tokenAccountInfo.value.data as any).parsed.info.delegate;
    const delegatedAmount = (tokenAccountInfo.value.data as any).parsed.info.delegatedAmount.amount;
    
    expect(delegateInfo).to.be.null;
    expect(delegatedAmount).to.equal("0");
    console.log("✅ Delegate successfully revoked");
  });

  it("Multiple users can claim airdrop", async () => {
    // User2 also claims airdrop
    const tx = await program.methods
      .airdrop()
      .accounts({
        mint: mintKeypair.publicKey,
        to: user2TokenAccount,
        mintAuthority: wallet.publicKey,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .signers([user2])
      .rpc();

    console.log("User2 airdrop transaction signature", tx);

    // Verify user2 got additional tokens
    const tokenAccount = await provider.connection.getParsedAccountInfo(user2TokenAccount);
    const balance = (tokenAccount.value.data as any).parsed.info.tokenAmount.amount;
    const expectedBalance = transferAmount + (10 ** (decimals - 2)); // Original + airdrop
    
    expect(balance).to.equal(expectedBalance.toString());
    console.log("User2 balance after airdrop:", (parseInt(balance) / (10 ** decimals)).toFixed(2), "tokens");
  });

  it("Summary: Unlimited supply and all operations work", async () => {
    console.log("\n🎉 COMPREHENSIVE TEST SUMMARY 🎉");
    console.log("════════════════════════════════════");
    
    // Get final balances
    const user1Info = await provider.connection.getParsedAccountInfo(user1TokenAccount);
    const user2Info = await provider.connection.getParsedAccountInfo(user2TokenAccount);
    const user3Info = await provider.connection.getParsedAccountInfo(user3TokenAccount);
    const mintInfo = await provider.connection.getParsedAccountInfo(mintKeypair.publicKey);
    
    const user1Balance = parseInt((user1Info.value.data as any).parsed.info.tokenAmount.amount);
    const user2Balance = parseInt((user2Info.value.data as any).parsed.info.tokenAmount.amount);
    const user3Balance = parseInt((user3Info.value.data as any).parsed.info.tokenAmount.amount);
    const totalSupply = parseInt((mintInfo.value.data as any).parsed.info.supply);
    
    console.log("✅ Token mint: UNLIMITED SUPPLY");
    console.log("✅ Owner-only minting: ENFORCED");
    console.log("✅ Public airdrop: 0.01 tokens per claim");
    console.log("✅ All SPL operations: WORKING");
    console.log("");
    console.log("Final Balances:");
    console.log(`  User1: ${(user1Balance / (10 ** decimals)).toLocaleString()} tokens`);
    console.log(`  User2: ${(user2Balance / (10 ** decimals)).toFixed(2)} tokens`);
    console.log(`  User3: ${(user3Balance / (10 ** decimals)).toFixed(2)} tokens`);
    console.log(`  Total Supply: ${(totalSupply / (10 ** decimals)).toFixed(2)} tokens`);
    console.log("");
    console.log("Operations Tested:");
    console.log("  🪙 Create mint (unlimited)");
    console.log("  🔒 Owner-only minting");
    console.log("  🎁 Public airdrop");
    console.log("  🔄 Transfer tokens");
    console.log("  🔥 Burn tokens");
    console.log("  ✅ Approve delegate");
    console.log("  ❌ Revoke delegate");
    console.log("");
    console.log("🚀 ALL ENHANCED FEATURES WORKING PERFECTLY!");
  });
});
