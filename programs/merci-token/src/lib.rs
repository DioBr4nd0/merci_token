use anchor_lang::prelude::*;
use anchor_spl::token::{self, Mint, Token, TokenAccount, MintTo, Transfer, Burn};

declare_id!("HTyQ6qzUZjb1ABz1yiXBQLMEPUG2SWxqPd3SSoXkozKc");


pub const MINT_AUTHORITY_SEED: &[u8] = b"mint_authority";

#[program]
pub mod merci_token {
    use super::*;

    pub fn create_mint(
        ctx: Context<CreateMint>,
        decimals: u8,
    ) -> Result<()> {
        let mint_config = &mut ctx.accounts.mint_config;
        mint_config.authority = ctx.accounts.payer.key();
        mint_config.mint = ctx.accounts.mint.key();
        
        msg!("Token mint created with {} decimals, unlimited supply, and PDA mint authority", decimals);
        msg!("Authorized minter: {}", mint_config.authority);
        Ok(())
    }

    pub fn mint_tokens(
        ctx: Context<MintTokens>,
        amount: u64,
    ) -> Result<()> {
        require!(
            ctx.accounts.authority.key() == ctx.accounts.mint_config.authority,
            TokenError::Unauthorized
        );
        
        let seeds = &[MINT_AUTHORITY_SEED, &[ctx.bumps.mint_authority]];
        let signer_seeds = &[&seeds[..]];

        let cpi_accounts = MintTo {
            mint: ctx.accounts.mint.to_account_info(),
            to: ctx.accounts.to.to_account_info(),
            authority: ctx.accounts.mint_authority.to_account_info(),
        };
        let cpi_program = ctx.accounts.token_program.to_account_info();
        let cpi_ctx = CpiContext::new_with_signer(cpi_program, cpi_accounts, signer_seeds);

        token::mint_to(cpi_ctx, amount)?;
        msg!("Owner minted {} tokens", amount);
        Ok(())
    }

    pub fn airdrop(
        ctx: Context<Airdrop>,
    ) -> Result<()> {
        let mint_decimals = ctx.accounts.mint.decimals;
        let airdrop_amount = 10_u64.pow((mint_decimals as u32).saturating_sub(2)); // 0.01 tokens
        
        let seeds = &[MINT_AUTHORITY_SEED, &[ctx.bumps.mint_authority]];
        let signer_seeds = &[&seeds[..]];

        let cpi_accounts = MintTo {
            mint: ctx.accounts.mint.to_account_info(),
            to: ctx.accounts.to.to_account_info(),
            authority: ctx.accounts.mint_authority.to_account_info(),
        };
        let cpi_program = ctx.accounts.token_program.to_account_info();
        let cpi_ctx = CpiContext::new_with_signer(cpi_program, cpi_accounts, signer_seeds);

        token::mint_to(cpi_ctx, airdrop_amount)?;
        msg!("Airdropped {} tokens to {} (PUBLIC FAUCET!)", airdrop_amount, ctx.accounts.to.key());
        Ok(())
    }

    pub fn transfer_tokens(
        ctx: Context<TransferTokens>,
        amount: u64,
    ) -> Result<()> {
        let cpi_accounts = Transfer {
            from: ctx.accounts.from.to_account_info(),
            to: ctx.accounts.to.to_account_info(),
            authority: ctx.accounts.authority.to_account_info(),
        };
        let cpi_program = ctx.accounts.token_program.to_account_info();
        let cpi_ctx = CpiContext::new(cpi_program, cpi_accounts);

        token::transfer(cpi_ctx, amount)?;
        msg!("Transferred {} tokens", amount);
        Ok(())
    }

    pub fn burn_tokens(
        ctx: Context<BurnTokens>,
        amount: u64,
    ) -> Result<()> {
        let cpi_accounts = Burn {
            mint: ctx.accounts.mint.to_account_info(),
            from: ctx.accounts.from.to_account_info(),
            authority: ctx.accounts.authority.to_account_info(),
        };
        let cpi_program = ctx.accounts.token_program.to_account_info();
        let cpi_ctx = CpiContext::new(cpi_program, cpi_accounts);

        token::burn(cpi_ctx, amount)?;
        msg!("Burned {} tokens", amount);
        Ok(())
    }

    pub fn change_admin(
        ctx: Context<ChangeAdmin>,
        new_admin: Pubkey,
    ) -> Result<()> {
        require!(
            ctx.accounts.current_admin.key() == ctx.accounts.mint_config.authority,
            TokenError::Unauthorized
        );

        let old_admin = ctx.accounts.mint_config.authority;
        ctx.accounts.mint_config.authority = new_admin;
        
        msg!("Admin changed from {} to {}", old_admin, new_admin);
        Ok(())
    }
}

#[derive(Accounts)]
#[instruction(decimals: u8)]
pub struct CreateMint<'info> {
    #[account(
        init,
        payer = payer,
        mint::decimals = decimals,
        mint::authority = mint_authority,
    )]
    pub mint: Account<'info, Mint>,
    #[account(
        init,
        payer = payer,
        space = 8 + 32 + 32, // discriminator + authority + mint
        seeds = [b"mint_config", mint.key().as_ref()],
        bump
    )]
    pub mint_config: Account<'info, MintConfig>,
    /// CHECK: PDA mint authority
    #[account(
        seeds = [MINT_AUTHORITY_SEED],
        bump
    )]
    pub mint_authority: AccountInfo<'info>,
    #[account(mut)]
    pub payer: Signer<'info>,
    pub rent: Sysvar<'info, Rent>,
    pub system_program: Program<'info, System>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct MintTokens<'info> {
    #[account(mut)]
    pub mint: Account<'info, Mint>,
    #[account(mut)]
    pub to: Account<'info, TokenAccount>,
    #[account(
        seeds = [b"mint_config", mint.key().as_ref()],
        bump,
        has_one = mint
    )]
    pub mint_config: Account<'info, MintConfig>,
    /// CHECK: PDA mint authority
    #[account(
        seeds = [MINT_AUTHORITY_SEED],
        bump
    )]
    pub mint_authority: AccountInfo<'info>,
    pub authority: Signer<'info>, // Owner who can initiate minting
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct Airdrop<'info> {
    #[account(mut)]
    pub mint: Account<'info, Mint>,
    #[account(mut)]
    pub to: Account<'info, TokenAccount>,
    /// CHECK: PDA mint authority - NO SIGNATURE REQUIRED!
    #[account(
        seeds = [MINT_AUTHORITY_SEED],
        bump
    )]
    pub mint_authority: AccountInfo<'info>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct TransferTokens<'info> {
    #[account(mut)]
    pub from: Account<'info, TokenAccount>,
    #[account(mut)]
    pub to: Account<'info, TokenAccount>,
    pub authority: Signer<'info>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct BurnTokens<'info> {
    #[account(mut)]
    pub mint: Account<'info, Mint>,
    #[account(mut)]
    pub from: Account<'info, TokenAccount>,
    pub authority: Signer<'info>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct ChangeAdmin<'info> {
    #[account(
        mut,
        seeds = [b"mint_config", mint_config.mint.key().as_ref()],
        bump,
        has_one = mint
    )]
    pub mint_config: Account<'info, MintConfig>,
    pub mint: Account<'info, Mint>,
    pub current_admin: Signer<'info>,
}

#[account]
pub struct MintConfig {
    pub authority: Pubkey,    // Who can mint tokens
    pub mint: Pubkey,         // The mint this config is for
}

#[error_code]
pub enum TokenError {
    #[msg("Unauthorized: Only mint authority can mint tokens")]
    Unauthorized,
}
