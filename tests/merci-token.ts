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

describe("merci-token", () => {
  // Configure the client to use the local cluster.
  anchor.setProvider(anchor.AnchorProvider.env());

  const program = anchor.workspace.MerciToken as Program<MerciToken>;
  const provider = anchor.getProvider();
  const wallet = provider.wallet;

  // Generate keypairs for mint and users
  const mintKeypair = anchor.web3.Keypair.generate();
  const user1 = anchor.web3.Keypair.generate();
  const user2 = anchor.web3.Keypair.generate();
  
  const decimals = 9;
  const mintAmount = 1000 * (10 ** decimals);
  const transferAmount = 100 * (10 ** decimals);

  it("Creates a token mint", async () => {
    // Airdrop SOL to users for account creation
    await provider.connection.confirmTransaction(
      await provider.connection.requestAirdrop(user1.publicKey, 1 * anchor.web3.LAMPORTS_PER_SOL)
    );
    await provider.connection.confirmTransaction(
      await provider.connection.requestAirdrop(user2.publicKey, 1 * anchor.web3.LAMPORTS_PER_SOL)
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

    // Verify mint was created
    const mintInfo = await provider.connection.getAccountInfo(mintKeypair.publicKey);
    expect(mintInfo).to.not.be.null;
  });

  it("Mints tokens to user1", async () => {
    // Get user1's associated token account address
    const user1TokenAccount = await getAssociatedTokenAddress(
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

    // Mint tokens to user1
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
  });

  it("Transfers tokens from user1 to user2", async () => {
    // Get token account addresses
    const user1TokenAccount = await getAssociatedTokenAddress(
      mintKeypair.publicKey,
      user1.publicKey
    );
    
    const user2TokenAccount = await getAssociatedTokenAddress(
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
    
    console.log("User1 balance:", user1Balance);
    console.log("User2 balance:", user2Balance);
  });
});
