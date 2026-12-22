use anchor_lang::prelude::*;
use anchor_spl::token::{self, Burn, Mint, MintTo, Token, TokenAccount, Transfer};

pub mod raydium;
use raydium::*;

declare_id!("GTNevcsACWZWWH1PMYbKmtcZCS5NJfgqUGnjNunqwNfT");

#[program]
pub mod simple_vault {
    use super::*;

    /// Создать vault для конкретного SPL-токена.
    /// Создаёт: VaultState PDA, vault_token_account PDA, share_mint PDA.
    pub fn initialize_vault(ctx: Context<InitializeVault>) -> Result<()> {
        let vault = &mut ctx.accounts.vault_state;
        vault.admin = ctx.accounts.admin.key();
        vault.strategist = ctx.accounts.admin.key();
        vault.token_mint = ctx.accounts.token_mint.key();
        vault.vault_token_account = ctx.accounts.vault_token_account.key();
        vault.share_mint = ctx.accounts.share_mint.key();
        vault.total_tokens = 0;
        vault.total_shares = 0;
        vault.bump = ctx.bumps.vault_state;
        vault.fee_bps = 0;
        vault.fee_wallet = Pubkey::default();
        vault.is_paused = false;
        vault.min_deposit = 0;
        vault.fees_collected_a = 0;
        vault.fees_collected_b = 0;
        vault.withdraw_lockup_secs = 0;
        vault.performance_fee_bps = 0;

        msg!("Vault initialized for mint: {}", vault.token_mint);
        emit!(VaultSnapshotEvent {
            vault: vault.key(),
            action: "initialize".to_string(),
            user: ctx.accounts.admin.key(),
            amount: 0,
            total_tokens: 0,
            total_shares: 0,
            timestamp: Clock::get()?.unix_timestamp,
        });
        Ok(())
    }

    /// Создать личную «карточку» пользователя в vault.
    /// У каждого пользователя ровно одна карточка (PDA от vault + user).
    pub fn create_user_card(ctx: Context<CreateUserCard>) -> Result<()> {
        let card = &mut ctx.accounts.user_card;
        card.vault = ctx.accounts.vault_state.key();
        card.owner = ctx.accounts.user.key();
        card.bump = ctx.bumps.user_card;

        msg!("User card created for: {}", card.owner);
        Ok(())
    }

    /// Пользователь вносит `amount` токенов → получает share-токены.
    ///
    /// Формула:
    ///   Первый депозит:       shares = amount  (1:1)
    ///   Последующие депозиты: shares = amount * total_shares / total_tokens
    pub fn deposit(ctx: Context<Deposit>, amount: u64) -> Result<()> {
        require!(amount > 0, VaultError::ZeroAmount);
        require!(!ctx.accounts.vault_state.in_market, VaultError::InMarket);
        require!(!ctx.accounts.vault_state.is_paused, VaultError::VaultPaused);
        require!(amount >= ctx.accounts.vault_state.min_deposit, VaultError::DepositTooSmall);

        let fee_amount = (amount as u128)
            .checked_mul(ctx.accounts.vault_state.fee_bps as u128)
            .and_then(|v| v.checked_div(10_000))
            .and_then(|v| u64::try_from(v).ok())
            .ok_or(VaultError::MathOverflow)?;
        let net_amount = amount.checked_sub(fee_amount).ok_or(VaultError::MathOverflow)?;
        require!(net_amount > 0, VaultError::DepositTooSmallAfterFee);

        if fee_amount > 0 {
            require!(ctx.accounts.vault_state.fee_wallet != Pubkey::default(), VaultError::FeeWalletNotSet);
            let fee_acc = ctx.accounts.fee_wallet.as_ref().ok_or(VaultError::FeeWalletNotSet)?;
            require_keys_eq!(fee_acc.key(), ctx.accounts.vault_state.fee_wallet, VaultError::FeeWalletMismatch);
            require_keys_eq!(fee_acc.mint, ctx.accounts.vault_state.token_mint, VaultError::WrongFeeToken);
        }

        let vault = &ctx.accounts.vault_state;

        // Сколько shares получит пользователь от net-взноса после комиссии
        let shares = if vault.total_shares == 0 || vault.total_tokens == 0 {
            net_amount
        } else {
            (net_amount as u128)
                .checked_mul(vault.total_shares as u128)
                .and_then(|v| v.checked_div(vault.total_tokens as u128))
                .and_then(|v| u64::try_from(v).ok())
                .ok_or(VaultError::MathOverflow)?
        };
        require!(shares > 0, VaultError::SharesTooSmall);

        // 1. Переводим токены: пользователь → vault
        token::transfer(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                Transfer {
                    from: ctx.accounts.user_token_account.to_account_info(),
                    to: ctx.accounts.vault_token_account.to_account_info(),
                    authority: ctx.accounts.user.to_account_info(),
                },
            ),
            amount,
        )?;

        // 2. Печатаем shares пользователю (подписывает vault PDA)
        let token_mint_key = ctx.accounts.vault_state.token_mint;
        let seeds = &[
            b"vault".as_ref(),
            token_mint_key.as_ref(),
            &[ctx.accounts.vault_state.bump],
        ];
        let signer = &[&seeds[..]];

        token::mint_to(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                MintTo {
                    mint: ctx.accounts.share_mint.to_account_info(),
                    to: ctx.accounts.user_share_account.to_account_info(),
                    authority: ctx.accounts.vault_state.to_account_info(),
                },
                signer,
            ),
            shares,
        )?;

        if fee_amount > 0 {
            let fee_acc = ctx.accounts.fee_wallet.as_ref().ok_or(VaultError::FeeWalletNotSet)?;
            token::transfer(
                CpiContext::new_with_signer(
                    ctx.accounts.token_program.to_account_info(),
                    Transfer {
                        from: ctx.accounts.vault_token_account.to_account_info(),
                        to: fee_acc.to_account_info(),
                        authority: ctx.accounts.vault_state.to_account_info(),
                    },
                    signer,
                ),
                fee_amount,
            )?;
        }

        // 3. Обновляем vault и карточку пользователя
        let vault = &mut ctx.accounts.vault_state;
        vault.total_tokens = vault.total_tokens.checked_add(net_amount).ok_or(VaultError::MathOverflow)?;
        vault.total_shares = vault.total_shares.checked_add(shares).ok_or(VaultError::MathOverflow)?;
        vault.fees_collected_a = vault.fees_collected_a.checked_add(fee_amount).ok_or(VaultError::MathOverflow)?;

        let now = Clock::get()?.unix_timestamp;
        let card = &mut ctx.accounts.user_card;
        card.deposited = card.deposited.checked_add(net_amount).ok_or(VaultError::MathOverflow)?;
        card.shares = card.shares.checked_add(shares).ok_or(VaultError::MathOverflow)?;
        card.last_deposit_ts = now;

        msg!(
            "Deposit: {} tokens -> {} shares (total_tokens={}, total_shares={})",
            amount, shares, vault.total_tokens, vault.total_shares
        );
        emit!(VaultSnapshotEvent {
            vault: vault.key(),
            action: "deposit".to_string(),
            user: ctx.accounts.user.key(),
            amount: net_amount,
            total_tokens: vault.total_tokens,
            total_shares: vault.total_shares,
            timestamp: now,
        });
        Ok(())
    }

    /// Пользователь возвращает `shares_amount` share-токенов → забирает свои токены.
    ///
    /// Формула: tokens = shares * total_tokens / total_shares
    pub fn withdraw(ctx: Context<Withdraw>, shares_amount: u64) -> Result<()> {
        execute_withdraw(ctx, shares_amount)
    }

    /// Пользователь выводит все свои share-токены за один вызов.
    pub fn withdraw_all(ctx: Context<Withdraw>) -> Result<()> {
        let shares_amount = ctx.accounts.user_share_account.amount;
        execute_withdraw(ctx, shares_amount)
    }

    /// Закрыть карточку пользователя, если у него не осталось shares, и вернуть ренту.
    pub fn close_user_card(ctx: Context<CloseUserCard>) -> Result<()> {
        require!(ctx.accounts.user_card.shares == 0, VaultError::SharesRemaining);
        msg!("User card closed for: {}", ctx.accounts.user.key());
        Ok(())
    }

    /// Админ настраивает паузу, минимальный депозит и комиссии
    pub fn set_deposit_config(ctx: Context<SetVaultAdmin>, fee_bps: u16, min_deposit: u64, is_paused: bool) -> Result<()> {
        require!(fee_bps <= 10_000, VaultError::InvalidFee);
        let vault = &mut ctx.accounts.vault_state;
        vault.fee_bps = fee_bps;
        vault.min_deposit = min_deposit;
        vault.is_paused = is_paused;
        Ok(())
    }

    /// Админ меняет кошелёк для получения комиссии
    pub fn set_fee_wallet(ctx: Context<SetFeeWallet>, fee_wallet: Pubkey) -> Result<()> {
        require_keys_neq!(fee_wallet, Pubkey::default(), VaultError::FeeWalletNotSet);
        ctx.accounts.vault_state.fee_wallet = fee_wallet;
        Ok(())
    }

    /// Админ ставит паузу на депозит/вывод
    pub fn set_paused(ctx: Context<SetVaultAdmin>, is_paused: bool) -> Result<()> {
        ctx.accounts.vault_state.is_paused = is_paused;
        Ok(())
    }

    /// Админ меняет минимальный депозит
    pub fn set_min_deposit(ctx: Context<SetVaultAdmin>, min_deposit: u64) -> Result<()> {
        ctx.accounts.vault_state.min_deposit = min_deposit;
        Ok(())
    }

    /// Админ задаёт задержку вывода после депозита (Cooldown / Lockup в секундах, защита от входа перед Yield).
    pub fn set_lockup(ctx: Context<SetVaultAdmin>, lockup_secs: i64) -> Result<()> {
        require!(lockup_secs >= 0 && lockup_secs <= 30 * 86_400, VaultError::InvalidLockup);
        let vault = &mut ctx.accounts.vault_state;
        vault.withdraw_lockup_secs = lockup_secs;
        emit!(VaultSnapshotEvent {
            vault: vault.key(),
            action: "set_lockup".to_string(),
            user: ctx.accounts.admin.key(),
            amount: lockup_secs as u64,
            total_tokens: vault.total_tokens,
            total_shares: vault.total_shares,
            timestamp: Clock::get()?.unix_timestamp,
        });
        Ok(())
    }

    /// Админ задаёт Performance Fee (комиссию с начисляемой прибыли в bps, максимум 5000 = 50%).
    pub fn set_performance_fee(ctx: Context<SetVaultAdmin>, performance_fee_bps: u16) -> Result<()> {
        require!(performance_fee_bps <= 5_000, VaultError::InvalidPerformanceFee);
        let vault = &mut ctx.accounts.vault_state;
        vault.performance_fee_bps = performance_fee_bps;
        emit!(VaultSnapshotEvent {
            vault: vault.key(),
            action: "set_performance_fee".to_string(),
            user: ctx.accounts.admin.key(),
            amount: performance_fee_bps as u64,
            total_tokens: vault.total_tokens,
            total_shares: vault.total_shares,
            timestamp: Clock::get()?.unix_timestamp,
        });
        Ok(())
    }

    /// Админ назначает отдельного стратега (strategist): он может управлять позициями Raydium и доходностью,
    /// но не имеет прав менять fee_wallet, паузу, комиссии или администратора.
    pub fn set_strategist(ctx: Context<SetVaultAdmin>, new_strategist: Pubkey) -> Result<()> {
        require_keys_neq!(new_strategist, Pubkey::default(), VaultError::InvalidStrategist);
        let vault = &mut ctx.accounts.vault_state;
        vault.strategist = new_strategist;
        msg!("Strategist updated to: {}", new_strategist);
        emit!(VaultSnapshotEvent {
            vault: vault.key(),
            action: "set_strategist".to_string(),
            user: new_strategist,
            amount: 0,
            total_tokens: vault.total_tokens,
            total_shares: vault.total_shares,
            timestamp: Clock::get()?.unix_timestamp,
        });
        Ok(())
    }

    /// Передача прав администратора vault другому кошельку.
    pub fn transfer_admin(ctx: Context<SetVaultAdmin>, new_admin: Pubkey) -> Result<()> {
        require_keys_neq!(new_admin, Pubkey::default(), VaultError::InvalidAdmin);
        let vault = &mut ctx.accounts.vault_state;
        let old_admin = vault.admin;
        vault.admin = new_admin;
        msg!("Admin transferred: {} -> {}", old_admin, new_admin);
        emit!(VaultSnapshotEvent {
            vault: vault.key(),
            action: "transfer_admin".to_string(),
            user: new_admin,
            amount: 0,
            total_tokens: vault.total_tokens,
            total_shares: vault.total_shares,
            timestamp: Clock::get()?.unix_timestamp,
        });
        Ok(())
    }

    /// Админ или стратег распределяет доходность в vault (с удержанием performance_fee_bps на fee_wallet).
    pub fn distribute_yield(ctx: Context<DistributeYield>, amount: u64) -> Result<()> {
        require!(amount > 0, VaultError::ZeroAmount);
        require!(!ctx.accounts.vault_state.in_market, VaultError::InMarket);
        require!(ctx.accounts.vault_state.total_shares > 0, VaultError::VaultEmpty);

        let perf_fee = (amount as u128)
            .checked_mul(ctx.accounts.vault_state.performance_fee_bps as u128)
            .and_then(|v| v.checked_div(10_000))
            .and_then(|v| u64::try_from(v).ok())
            .ok_or(VaultError::MathOverflow)?;
        let net_yield = amount.checked_sub(perf_fee).ok_or(VaultError::MathOverflow)?;
        require!(net_yield > 0, VaultError::ZeroAmount);

        if perf_fee > 0 {
            require!(ctx.accounts.vault_state.fee_wallet != Pubkey::default(), VaultError::FeeWalletNotSet);
            let fee_acc = ctx.accounts.fee_wallet.as_ref().ok_or(VaultError::FeeWalletNotSet)?;
            require_keys_eq!(fee_acc.key(), ctx.accounts.vault_state.fee_wallet, VaultError::FeeWalletMismatch);
            require_keys_eq!(fee_acc.mint, ctx.accounts.vault_state.token_mint, VaultError::WrongFeeToken);

            // Если отправитель и fee_wallet — разные токен-аккаунты, переводим performance fee на fee_wallet
            if ctx.accounts.admin_token_account.key() != fee_acc.key() {
                token::transfer(
                    CpiContext::new(
                        ctx.accounts.token_program.to_account_info(),
                        Transfer {
                            from: ctx.accounts.admin_token_account.to_account_info(),
                            to: fee_acc.to_account_info(),
                            authority: ctx.accounts.admin.to_account_info(),
                        },
                    ),
                    perf_fee,
                )?;
            }
        }

        token::transfer(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                Transfer {
                    from: ctx.accounts.admin_token_account.to_account_info(),
                    to: ctx.accounts.vault_token_account.to_account_info(),
                    authority: ctx.accounts.admin.to_account_info(),
                },
            ),
            net_yield,
        )?;

        let vault = &mut ctx.accounts.vault_state;
        vault.total_tokens = vault.total_tokens.checked_add(net_yield).ok_or(VaultError::MathOverflow)?;
        vault.fees_collected_a = vault.fees_collected_a.checked_add(perf_fee).ok_or(VaultError::MathOverflow)?;

        msg!(
            "Yield distributed: +{} net (perf_fee={}, total_tokens={}, total_shares={})",
            net_yield, perf_fee, vault.total_tokens, vault.total_shares
        );
        emit!(VaultSnapshotEvent {
            vault: vault.key(),
            action: "yield".to_string(),
            user: ctx.accounts.admin.key(),
            amount: net_yield,
            total_tokens: vault.total_tokens,
            total_shares: vault.total_shares,
            timestamp: Clock::get()?.unix_timestamp,
        });
        Ok(())
    }

    // ─── Недели 12–13: Raydium CLMM (код в raydium.rs) ──────────────────────

    /// Админ заводит vault второй токен пары (TOKEN_B пула).
    pub fn add_pair_token(ctx: Context<AddPairToken>) -> Result<()> {
        raydium::add_pair_token(ctx)
    }

    /// Неделя 12. Админ обменивает токены vault через пул Raydium.
    pub fn swap<'a, 'b, 'c: 'info, 'info>(
        ctx: Context<'a, 'b, 'c, 'info, VaultSwap<'info>>,
        amount_in: u64,
        min_amount_out: u64,
        a_to_b: bool,
    ) -> Result<()> {
        raydium::swap(ctx, amount_in, min_amount_out, a_to_b)
    }

    /// Неделя 13. Админ открывает позицию vault в ценовом диапазоне.
    pub fn open_position<'a, 'b, 'c: 'info, 'info>(
        ctx: Context<'a, 'b, 'c, 'info, VaultOpenPosition<'info>>,
        tick_lower_index: i32,
        tick_upper_index: i32,
        tick_array_lower_start_index: i32,
        tick_array_upper_start_index: i32,
        amount_0_max: u64,
        amount_1_max: u64,
        base_0: bool,
    ) -> Result<()> {
        raydium::open_position(
            ctx,
            tick_lower_index,
            tick_upper_index,
            tick_array_lower_start_index,
            tick_array_upper_start_index,
            amount_0_max,
            amount_1_max,
            base_0,
        )
    }

    /// Неделя 13. Админ докладывает токены в уже открытую позицию.
    pub fn increase_liquidity<'a, 'b, 'c: 'info, 'info>(
        ctx: Context<'a, 'b, 'c, 'info, VaultPosition<'info>>,
        liquidity: u128,
        amount_0_max: u64,
        amount_1_max: u64,
        base_0: bool,
    ) -> Result<()> {
        raydium::increase_liquidity(ctx, liquidity, amount_0_max, amount_1_max, base_0)
    }

    /// Неделя 13. Админ забирает накопленные комиссии позиции в vault.
    pub fn collect_fees<'a, 'b, 'c: 'info, 'info>(
        ctx: Context<'a, 'b, 'c, 'info, VaultPosition<'info>>,
    ) -> Result<()> {
        raydium::collect_fees(ctx)
    }

    /// Неделя 13. Админ закрывает позицию: всё возвращается в vault.
    pub fn close_position<'a, 'b, 'c: 'info, 'info>(
        ctx: Context<'a, 'b, 'c, 'info, VaultPosition<'info>>,
        amount_0_min: u64,
        amount_1_min: u64,
    ) -> Result<()> {
        raydium::close_position(ctx, amount_0_min, amount_1_min)
    }

    /// Вернуть vault в обычный режим, когда всё снова в TOKEN_A.
    pub fn sync_vault(ctx: Context<SyncVault>) -> Result<()> {
        raydium::sync_vault(ctx)
    }
}

fn execute_withdraw(ctx: Context<Withdraw>, shares_amount: u64) -> Result<()> {
    require!(shares_amount > 0, VaultError::ZeroAmount);
    require!(!ctx.accounts.vault_state.in_market, VaultError::InMarket);
    require!(!ctx.accounts.vault_state.is_paused, VaultError::VaultPaused);

    let vault = &ctx.accounts.vault_state;
    require!(vault.total_shares > 0, VaultError::VaultEmpty);

    // Защита от входа перед Yield: Cooldown / Lockup после последнего депозита
    if vault.withdraw_lockup_secs > 0 {
        let now = Clock::get()?.unix_timestamp;
        let elapsed = now.saturating_sub(ctx.accounts.user_card.last_deposit_ts);
        require!(elapsed >= vault.withdraw_lockup_secs, VaultError::WithdrawLocked);
    }

    // Сколько токенов положено за эти shares
    let tokens_out = (shares_amount as u128)
        .checked_mul(vault.total_tokens as u128)
        .and_then(|v| v.checked_div(vault.total_shares as u128))
        .and_then(|v| u64::try_from(v).ok())
        .ok_or(VaultError::MathOverflow)?;
    require!(tokens_out > 0, VaultError::WithdrawTooSmall);

    // 1. Сжигаем shares пользователя (подписывает сам пользователь)
    token::burn(
        CpiContext::new(
            ctx.accounts.token_program.to_account_info(),
            Burn {
                mint: ctx.accounts.share_mint.to_account_info(),
                from: ctx.accounts.user_share_account.to_account_info(),
                authority: ctx.accounts.user.to_account_info(),
            },
        ),
        shares_amount,
    )?;

    // 2. Отправляем токены: vault → пользователь (подписывает vault PDA)
    let token_mint_key = ctx.accounts.vault_state.token_mint;
    let seeds = &[
        b"vault".as_ref(),
        token_mint_key.as_ref(),
        &[ctx.accounts.vault_state.bump],
    ];
    let signer = &[&seeds[..]];

    token::transfer(
        CpiContext::new_with_signer(
            ctx.accounts.token_program.to_account_info(),
            Transfer {
                from: ctx.accounts.vault_token_account.to_account_info(),
                to: ctx.accounts.user_token_account.to_account_info(),
                authority: ctx.accounts.vault_state.to_account_info(),
            },
            signer,
        ),
        tokens_out,
    )?;

    // 3. Обновляем vault и карточку пользователя
    let vault = &mut ctx.accounts.vault_state;
    vault.total_tokens = vault.total_tokens.checked_sub(tokens_out).ok_or(VaultError::MathOverflow)?;
    vault.total_shares = vault.total_shares.checked_sub(shares_amount).ok_or(VaultError::MathOverflow)?;

    // saturating: shares можно передать другому кошельку, тогда в карточке их может быть меньше
    let card = &mut ctx.accounts.user_card;
    card.deposited = card.deposited.saturating_sub(tokens_out);
    card.shares = card.shares.saturating_sub(shares_amount);

    msg!(
        "Withdraw: {} shares -> {} tokens (total_tokens={}, total_shares={})",
        shares_amount, tokens_out, vault.total_tokens, vault.total_shares
    );
    emit!(VaultSnapshotEvent {
        vault: vault.key(),
        action: "withdraw".to_string(),
        user: ctx.accounts.user.key(),
        amount: tokens_out,
        total_tokens: vault.total_tokens,
        total_shares: vault.total_shares,
        timestamp: Clock::get()?.unix_timestamp,
    });
    Ok(())
}

// ─────────────────────────────────────────────────────────────────────────────
// Accounts
// ─────────────────────────────────────────────────────────────────────────────

#[derive(Accounts)]
pub struct InitializeVault<'info> {
    /// VaultState PDA — seeds: ["vault", token_mint]
    #[account(
        init,
        payer = admin,
        space = VaultState::LEN,
        seeds = [b"vault", token_mint.key().as_ref()],
        bump,
    )]
    pub vault_state: Account<'info, VaultState>,

    /// Token account, принадлежащий vault PDA
    #[account(
        init,
        payer = admin,
        token::mint = token_mint,
        token::authority = vault_state,
        seeds = [b"vault_tokens", token_mint.key().as_ref()],
        bump,
    )]
    pub vault_token_account: Account<'info, TokenAccount>,

    /// Mint для shares — выпускается vault PDA
    #[account(
        init,
        payer = admin,
        mint::decimals = 6,
        mint::authority = vault_state,
        seeds = [b"share_mint", token_mint.key().as_ref()],
        bump,
    )]
    pub share_mint: Account<'info, Mint>,

    /// SPL-токен, который принимает vault
    pub token_mint: Account<'info, Mint>,

    #[account(mut)]
    pub admin: Signer<'info>,

    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
    pub rent: Sysvar<'info, Rent>,
}

#[derive(Accounts)]
pub struct CreateUserCard<'info> {
    #[account(
        seeds = [b"vault", vault_state.token_mint.as_ref()],
        bump = vault_state.bump,
    )]
    pub vault_state: Account<'info, VaultState>,

    /// UserCard PDA — seeds: ["user_card", vault_state, user]
    #[account(
        init,
        payer = user,
        space = UserCard::LEN,
        seeds = [b"user_card", vault_state.key().as_ref(), user.key().as_ref()],
        bump,
    )]
    pub user_card: Account<'info, UserCard>,

    #[account(mut)]
    pub user: Signer<'info>,

    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Deposit<'info> {
    #[account(
        mut,
        seeds = [b"vault", vault_state.token_mint.as_ref()],
        bump = vault_state.bump,
    )]
    pub vault_state: Account<'info, VaultState>,

    /// Карточка пользователя — депозит возможен только после create_user_card
    #[account(
        mut,
        seeds = [b"user_card", vault_state.key().as_ref(), user.key().as_ref()],
        bump = user_card.bump,
    )]
    pub user_card: Account<'info, UserCard>,

    /// Токен-аккаунт vault — принимает токены
    #[account(
        mut,
        seeds = [b"vault_tokens", vault_state.token_mint.as_ref()],
        bump,
        token::mint = vault_state.token_mint,
        token::authority = vault_state,
    )]
    pub vault_token_account: Account<'info, TokenAccount>,

    /// Share mint — vault печатает shares
    #[account(
        mut,
        seeds = [b"share_mint", vault_state.token_mint.as_ref()],
        bump,
        mint::authority = vault_state,
    )]
    pub share_mint: Account<'info, Mint>,

    /// Токен-аккаунт пользователя (откуда списываем токены)
    #[account(
        mut,
        token::mint = vault_state.token_mint,
        token::authority = user,
    )]
    pub user_token_account: Account<'info, TokenAccount>,

    /// Share-аккаунт пользователя (куда придут shares)
    #[account(
        mut,
        token::mint = share_mint,
        token::authority = user,
    )]
    pub user_share_account: Account<'info, TokenAccount>,

    /// Опциональный токен-аккаунт для получения комиссии (нужен, если fee_bps > 0)
    #[account(mut)]
    pub fee_wallet: Option<Account<'info, TokenAccount>>,

    #[account(mut)]
    pub user: Signer<'info>,

    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct SetVaultAdmin<'info> {
    #[account(
        mut,
        has_one = admin @ VaultError::Unauthorized,
        seeds = [b"vault", vault_state.token_mint.as_ref()],
        bump = vault_state.bump,
    )]
    pub vault_state: Account<'info, VaultState>,
    pub admin: Signer<'info>,
}

#[derive(Accounts)]
pub struct SetFeeWallet<'info> {
    #[account(
        mut,
        has_one = admin @ VaultError::Unauthorized,
        seeds = [b"vault", vault_state.token_mint.as_ref()],
        bump = vault_state.bump,
    )]
    pub vault_state: Account<'info, VaultState>,
    pub admin: Signer<'info>,
}

#[derive(Accounts)]
pub struct CloseUserCard<'info> {
    #[account(
        seeds = [b"vault", vault_state.token_mint.as_ref()],
        bump = vault_state.bump,
    )]
    pub vault_state: Account<'info, VaultState>,

    #[account(
        mut,
        close = user,
        seeds = [b"user_card", vault_state.key().as_ref(), user.key().as_ref()],
        bump = user_card.bump,
        constraint = user_card.owner == user.key() @ VaultError::Unauthorized,
    )]
    pub user_card: Account<'info, UserCard>,

    #[account(mut)]
    pub user: Signer<'info>,
}

#[derive(Accounts)]
pub struct DistributeYield<'info> {
    #[account(
        mut,
        constraint = (admin.key() == vault_state.admin || admin.key() == vault_state.strategist) @ VaultError::Unauthorized,
        seeds = [b"vault", vault_state.token_mint.as_ref()],
        bump = vault_state.bump,
    )]
    pub vault_state: Account<'info, VaultState>,

    #[account(
        mut,
        seeds = [b"vault_tokens", vault_state.token_mint.as_ref()],
        bump,
        token::mint = vault_state.token_mint,
        token::authority = vault_state,
    )]
    pub vault_token_account: Account<'info, TokenAccount>,

    #[account(
        mut,
        token::mint = vault_state.token_mint,
        token::authority = admin,
    )]
    pub admin_token_account: Account<'info, TokenAccount>,

    /// Опциональный токен-аккаунт для получения Performance Fee (нужен, если performance_fee_bps > 0)
    #[account(mut)]
    pub fee_wallet: Option<Account<'info, TokenAccount>>,

    pub admin: Signer<'info>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct Withdraw<'info> {
    #[account(
        mut,
        seeds = [b"vault", vault_state.token_mint.as_ref()],
        bump = vault_state.bump,
    )]
    pub vault_state: Account<'info, VaultState>,

    /// Карточка пользователя — вывод возможен только с карточкой
    #[account(
        mut,
        seeds = [b"user_card", vault_state.key().as_ref(), user.key().as_ref()],
        bump = user_card.bump,
    )]
    pub user_card: Account<'info, UserCard>,

    /// Токен-аккаунт vault — отправляет токены пользователю
    #[account(
        mut,
        seeds = [b"vault_tokens", vault_state.token_mint.as_ref()],
        bump,
        token::mint = vault_state.token_mint,
        token::authority = vault_state,
    )]
    pub vault_token_account: Account<'info, TokenAccount>,

    /// Share mint — тут сжигаются shares
    #[account(
        mut,
        seeds = [b"share_mint", vault_state.token_mint.as_ref()],
        bump,
        mint::authority = vault_state,
    )]
    pub share_mint: Account<'info, Mint>,

    /// Токен-аккаунт пользователя (куда придут токены)
    #[account(
        mut,
        token::mint = vault_state.token_mint,
        token::authority = user,
    )]
    pub user_token_account: Account<'info, TokenAccount>,

    /// Share-аккаунт пользователя (откуда сжигаем shares)
    #[account(
        mut,
        token::mint = share_mint,
        token::authority = user,
    )]
    pub user_share_account: Account<'info, TokenAccount>,

    #[account(mut)]
    pub user: Signer<'info>,

    pub token_program: Program<'info, Token>,
}

// ─────────────────────────────────────────────────────────────────────────────
// State
// ─────────────────────────────────────────────────────────────────────────────

#[account]
#[derive(Default)]
pub struct VaultState {
    pub admin: Pubkey,               // 32
    pub token_mint: Pubkey,          // 32 — SPL-токен vault'а
    pub vault_token_account: Pubkey, // 32 — PDA для токенов
    pub share_mint: Pubkey,          // 32 — mint для shares
    pub total_tokens: u64,           // 8  — всего токенов в vault
    pub total_shares: u64,           // 8  — всего выпущено shares
    pub bump: u8,                    // 1
    pub token_mint_b: Pubkey,        // 32 — второй токен пары (неделя 12), default = нет
    pub vault_token_account_b: Pubkey, // 32 — PDA для TOKEN_B
    pub position_nft_mint: Pubkey,   // 32 — NFT открытой позиции (неделя 13), default = нет
    pub in_market: bool,             // 1  — деньги в TOKEN_B/позиции: deposit и withdraw на паузе
    pub fee_bps: u16,                // 2  — комиссия в базисных пунктах (0.01%), default = 0
    pub fee_wallet: Pubkey,          // 32 — кошелёк для получения комиссии, default = адрес админа
    pub is_paused: bool,             // 1  — пауза на депозит/вывод, default = false
    pub min_deposit: u64,           // 8  — минимальный депозит для участия в пуле, default = 0
    pub fees_collected_a: u64,       // 8  — собрано комиссии в TOKEN_A (vault), default = 0
    pub fees_collected_b: u64,       // 8  — собрано комиссии в TOKEN_B (пул Raydium), default = 0
    pub strategist: Pubkey,          // 32 — роль стратега (Raydium CLMM и yield), default = admin
    pub withdraw_lockup_secs: i64,   // 8  — cooldown/lockup вывода после депозита (секунды), default = 0
    pub performance_fee_bps: u16,    // 2  — комиссия с начисляемой прибыли (bps, max 5000 = 50%), default = 0
}

impl VaultState {
    pub const LEN: usize =
        8 + 32 + 32 + 32 + 32 + 8 + 8 + 1 + 32 + 32 + 32 + 1 + 2 + 32 + 1 + 8 + 8 + 8 + 32 + 8 + 2;
}

/// Карточка пользователя в vault.
#[account]
#[derive(Default)]
pub struct UserCard {
    pub vault: Pubkey,        // 32 — к какому vault относится
    pub owner: Pubkey,        // 32 — владелец карточки
    pub deposited: u64,       // 8 — сколько токенов внёс пользователь
    pub shares: u64,          // 8 — сколько shares у пользователя
    pub bump: u8,             // 1
    pub last_deposit_ts: i64, // 8 — unix timestamp последнего депозита (для withdraw lockup)
}

impl UserCard {
    pub const LEN: usize = 8 + 32 + 32 + 8 + 8 + 1 + 8;
}

// ─────────────────────────────────────────────────────────────────────────────
// Errors
// ─────────────────────────────────────────────────────────────────────────────

#[error_code]
pub enum VaultError {
    #[msg("Amount must be greater than zero")]
    ZeroAmount,
    #[msg("Shares would be zero - deposit too small")]
    SharesTooSmall,
    #[msg("Vault is empty")]
    VaultEmpty,
    #[msg("Withdraw amount too small")]
    WithdrawTooSmall,
    #[msg("Math overflow")]
    MathOverflow,
    #[msg("Unauthorized: only admin can call this")]
    Unauthorized,
    #[msg("Vault funds are in the market: deposit/withdraw paused until sync_vault")]
    InMarket,
    #[msg("Pair token (TOKEN_B) is not set: call add_pair_token")]
    PairNotSet,
    #[msg("Pair token must differ from vault token")]
    SameToken,
    #[msg("Pool does not match vault token pair")]
    WrongPool,
    #[msg("tick_lower must be less than tick_upper")]
    InvalidTickRange,
    #[msg("Position is already open")]
    PositionAlreadyOpen,
    #[msg("No open position")]
    NoOpenPosition,
    #[msg("Cannot sync: position is still open, call close_position first")]
    PositionOpen,
    #[msg("Cannot sync: vault still holds TOKEN_B, swap it back to TOKEN_A first")]
    TokenBNotZero,
    #[msg("Invalid fee basis points")]
    InvalidFee,
    #[msg("Fee wallet not set")]
    FeeWalletNotSet,
    #[msg("Vault is paused: deposits and withdrawals are temporarily disabled")]
    VaultPaused,
    #[msg("Deposit amount is less than the minimum required")]
    DepositTooSmall,
    #[msg("Deposit amount after fee deduction is too small")]
    DepositTooSmallAfterFee,
    #[msg("Fee wallet mismatch")]
    FeeWalletMismatch,
    #[msg("Wrong fee token")]
    WrongFeeToken,
    #[msg("Cannot close user card while shares remain")]
    SharesRemaining,
    #[msg("Swap amount exceeds 50% of vault TOKEN_A balance")]
    SwapLimitExceeded,
    #[msg("Withdrawal is locked: cooldown period after deposit has not elapsed")]
    WithdrawLocked,
    #[msg("Invalid lockup duration (must be between 0 and 30 days)")]
    InvalidLockup,
    #[msg("Invalid performance fee (must be <= 5000 bps / 50%)")]
    InvalidPerformanceFee,
    #[msg("New admin address cannot be default pubkey")]
    InvalidAdmin,
    #[msg("Strategist address cannot be default pubkey")]
    InvalidStrategist,
}

// ─────────────────────────────────────────────────────────────────────────────
// Events
// ─────────────────────────────────────────────────────────────────────────────

#[event]
pub struct VaultSnapshotEvent {
    pub vault: Pubkey,
    pub action: String,
    pub user: Pubkey,
    pub amount: u64,
    pub total_tokens: u64,
    pub total_shares: u64,
    pub timestamp: i64,
}
