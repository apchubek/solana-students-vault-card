// Всё общение с контрактом: адреса PDA, чтение состояния и действия пользователя/админа.
import { AnchorProvider, BN, Program } from "@coral-xyz/anchor";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  getAccount,
  getAssociatedTokenAddressSync,
  getMint,
} from "@solana/spl-token";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import idl from "../idl/simple_vault.json";
import type { SimpleVault } from "../idl/simple_vault";
import { PROGRAM_ID, RPC_URL, TOKEN_MINT } from "../config";
import type { BrowserWallet } from "./wallet";
import { tokenBalance } from "./balance";
import { tickToPrice } from "./math";

const RAYDIUM_CLMM_DEVNET = new PublicKey("DRayAUgENGQBKVaX8owNhgzkEDyoHTGVEGHVJT1E9pfH");

export const connection = new Connection(RPC_URL, "confirmed");

const toBig = (bn: BN) => BigInt(bn.toString());
const toBN = (n: bigint) => new BN(n.toString());

// Те же seeds, что в lib.rs
const pda = (...seeds: Buffer[]) => PublicKey.findProgramAddressSync(seeds, PROGRAM_ID)[0];
export const vaultPdaFor = (mint: PublicKey) => pda(Buffer.from("vault"), mint.toBuffer());
export const cardPdaFor = (vault: PublicKey, user: PublicKey) =>
  pda(Buffer.from("user_card"), vault.toBuffer(), user.toBuffer());

export const vaultPda = vaultPdaFor(TOKEN_MINT);
export const vaultTokensPda = pda(Buffer.from("vault_tokens"), TOKEN_MINT.toBuffer());
export const shareMintPda = pda(Buffer.from("share_mint"), TOKEN_MINT.toBuffer());
export const cardPda = (user: PublicKey) => cardPdaFor(vaultPda, user);

// Для чтения подпись не нужна: «кошелёк», который отказывается подписывать
const readOnlySigner = {
  publicKey: Keypair.generate().publicKey,
  signTransaction: () => Promise.reject(new Error("Подключите кошелёк")),
  signAllTransactions: () => Promise.reject(new Error("Подключите кошелёк")),
};
let readOnlyProgram: Program<SimpleVault> | undefined;

/** Программа для чтения (без кошелька) или для отправки транзакций (с кошельком). */
export function getProgram(wallet?: BrowserWallet): Program<SimpleVault> {
  if (!wallet && readOnlyProgram) return readOnlyProgram;
  const provider = new AnchorProvider(connection, (wallet ?? readOnlySigner) as any, { commitment: "confirmed" });
  const program = new Program<SimpleVault>(idl as SimpleVault, provider);
  if (!wallet) readOnlyProgram = program;
  return program;
}

export interface ClmmPositionView {
  poolId: PublicKey;
  tickLower: number;
  tickUpper: number;
  tickCurrent: number;
  priceLower: number;
  priceUpper: number;
  priceCurrent: number;
  inRange: boolean;
}

export interface VaultView {
  admin: PublicKey;
  strategist: PublicKey;
  decimals: number;
  totalTokens: bigint;
  totalShares: bigint;
  inMarket: boolean;
  pairSet: boolean;
  positionOpen: boolean;
  tokenMintB: PublicKey;
  vaultTokenAccountB: PublicKey;
  positionNftMint: PublicKey;
  tokenBBalance: bigint;
  clmmPosition?: ClmmPositionView;
  feeBps: number;
  feeWallet: PublicKey;
  isPaused: boolean;
  minDeposit: bigint;
  feesCollectedA: bigint;
  feesCollectedB: bigint;
  withdrawLockupSecs: number;
  performanceFeeBps: number;
}

async function loadClmmPosition(nftMint: PublicKey): Promise<ClmmPositionView | undefined> {
  try {
    const [personalPosPda] = PublicKey.findProgramAddressSync(
      [Buffer.from("position"), nftMint.toBuffer()],
      RAYDIUM_CLMM_DEVNET
    );
    const posAcc = await connection.getAccountInfo(personalPosPda);
    if (!posAcc || posAcc.data.length < 81) return undefined;

    const posView = new DataView(posAcc.data.buffer, posAcc.data.byteOffset, posAcc.data.byteLength);
    const poolId = new PublicKey(posAcc.data.subarray(41, 73));
    const tickLower = posView.getInt32(73, true);
    const tickUpper = posView.getInt32(77, true);

    const poolAcc = await connection.getAccountInfo(poolId);
    if (!poolAcc || poolAcc.data.length < 273) return undefined;

    const poolView = new DataView(poolAcc.data.buffer, poolAcc.data.byteOffset, poolAcc.data.byteLength);
    const dec0 = poolAcc.data[233];
    const dec1 = poolAcc.data[234];
    const tickCurrent = poolView.getInt32(269, true);

    return {
      poolId,
      tickLower,
      tickUpper,
      tickCurrent,
      priceLower: tickToPrice(tickLower, dec0, dec1),
      priceUpper: tickToPrice(tickUpper, dec0, dec1),
      priceCurrent: tickToPrice(tickCurrent, dec0, dec1),
      inRange: tickCurrent >= tickLower && tickCurrent < tickUpper,
    };
  } catch {
    return undefined;
  }
}

/** null — vault для этого токена ещё не создан. */
export async function loadVault(): Promise<VaultView | null> {
  const program = getProgram();
  const state = await program.account.vaultState.fetchNullable(vaultPda);
  if (!state) return null;
  const pairSet = !state.tokenMintB.equals(PublicKey.default);
  const positionOpen = !state.positionNftMint.equals(PublicKey.default);

  const [mint, tokenBAcc, clmmPosition] = await Promise.all([
    getMint(connection, TOKEN_MINT),
    pairSet
      ? getAccount(connection, state.vaultTokenAccountB).catch(() => null)
      : Promise.resolve(null),
    positionOpen ? loadClmmPosition(state.positionNftMint) : Promise.resolve(undefined),
  ]);

  return {
    admin: state.admin,
    strategist: state.strategist,
    decimals: mint.decimals,
    totalTokens: toBig(state.totalTokens),
    totalShares: toBig(state.totalShares),
    inMarket: state.inMarket,
    pairSet,
    positionOpen,
    tokenMintB: state.tokenMintB,
    vaultTokenAccountB: state.vaultTokenAccountB,
    positionNftMint: state.positionNftMint,
    tokenBBalance: tokenBAcc?.amount ?? 0n,
    clmmPosition,
    feeBps: state.feeBps,
    feeWallet: state.feeWallet,
    isPaused: state.isPaused,
    minDeposit: toBig(state.minDeposit),
    feesCollectedA: toBig(state.feesCollectedA),
    feesCollectedB: toBig(state.feesCollectedB),
    withdrawLockupSecs: Number(state.withdrawLockupSecs.toString()),
    performanceFeeBps: state.performanceFeeBps,
  };
}

export interface UserView {
  sol: number; // в SOL
  tokens: bigint; // TOKEN_A на кошельке
  shares: bigint; // share-токены на кошельке
  card: { deposited: bigint; shares: bigint; lastDepositTs: number } | null;
}

export async function loadUser(owner: PublicKey): Promise<UserView> {
  const program = getProgram();
  const [lamports, tokens, shares, card] = await Promise.all([
    connection.getBalance(owner),
    tokenBalance(connection, owner, TOKEN_MINT),
    tokenBalance(connection, owner, shareMintPda),
    program.account.userCard.fetchNullable(cardPda(owner)),
  ]);
  return {
    sol: lamports / 1e9,
    tokens,
    shares,
    card: card
      ? {
          deposited: toBig(card.deposited),
          shares: toBig(card.shares),
          lastDepositTs: Number(card.lastDepositTs.toString()),
        }
      : null,
  };
}

// ─── Действия пользователя ───────────────────────────────────────────────────

export function createCard(wallet: BrowserWallet): Promise<string> {
  return getProgram(wallet)
    .methods.createUserCard()
    .accountsPartial({ vaultState: vaultPda, userCard: cardPda(wallet.publicKey), user: wallet.publicKey })
    .rpc();
}

export function closeCard(wallet: BrowserWallet): Promise<string> {
  return getProgram(wallet)
    .methods.closeUserCard()
    .accountsPartial({ vaultState: vaultPda, userCard: cardPda(wallet.publicKey), user: wallet.publicKey })
    .rpc();
}

function userAccounts(user: PublicKey) {
  return {
    vaultState: vaultPda,
    userCard: cardPda(user),
    vaultTokenAccount: vaultTokensPda,
    shareMint: shareMintPda,
    userTokenAccount: getAssociatedTokenAddressSync(TOKEN_MINT, user),
    userShareAccount: getAssociatedTokenAddressSync(shareMintPda, user),
    user,
  };
}

/** deposit. Если у пользователя ещё нет аккаунта для shares — создаём его в той же транзакции. */
export function deposit(wallet: BrowserWallet, amount: bigint, feeWallet?: PublicKey): Promise<string> {
  const accounts = userAccounts(wallet.publicKey);
  const feeAccount = feeWallet && !feeWallet.equals(PublicKey.default) ? feeWallet : null;
  return getProgram(wallet)
    .methods.deposit(toBN(amount))
    .accountsPartial({ ...accounts, feeWallet: feeAccount })
    .preInstructions([
      createAssociatedTokenAccountIdempotentInstruction(
        wallet.publicKey,
        accounts.userShareAccount,
        wallet.publicKey,
        shareMintPda
      ),
    ])
    .rpc();
}

/** withdraw. Аккаунт для TOKEN_A тоже создаём, если его нет. */
export function withdraw(wallet: BrowserWallet, shares: bigint): Promise<string> {
  const accounts = userAccounts(wallet.publicKey);
  return getProgram(wallet)
    .methods.withdraw(toBN(shares))
    .accountsPartial(accounts)
    .preInstructions([
      createAssociatedTokenAccountIdempotentInstruction(
        wallet.publicKey,
        accounts.userTokenAccount,
        wallet.publicKey,
        TOKEN_MINT
      ),
    ])
    .rpc();
}

/** withdraw_all: сжечь все shares пользователя за один вызов. */
export function withdrawAll(wallet: BrowserWallet): Promise<string> {
  const accounts = userAccounts(wallet.publicKey);
  return getProgram(wallet)
    .methods.withdrawAll()
    .accountsPartial(accounts)
    .preInstructions([
      createAssociatedTokenAccountIdempotentInstruction(
        wallet.publicKey,
        accounts.userTokenAccount,
        wallet.publicKey,
        TOKEN_MINT
      ),
    ])
    .rpc();
}

// ─── Действия администратора ─────────────────────────────────────────────────

export function setPaused(wallet: BrowserWallet, paused: boolean): Promise<string> {
  return getProgram(wallet)
    .methods.setPaused(paused)
    .accountsPartial({ vaultState: vaultPda, admin: wallet.publicKey })
    .rpc();
}

export function setDepositConfig(
  wallet: BrowserWallet,
  feeBps: number,
  minDeposit: bigint,
  isPaused: boolean
): Promise<string> {
  return getProgram(wallet)
    .methods.setDepositConfig(feeBps, toBN(minDeposit), isPaused)
    .accountsPartial({ vaultState: vaultPda, admin: wallet.publicKey })
    .rpc();
}

export function distributeYield(wallet: BrowserWallet, amount: bigint, feeWallet?: PublicKey): Promise<string> {
  const feeAccount = feeWallet && !feeWallet.equals(PublicKey.default) ? feeWallet : null;
  return getProgram(wallet)
    .methods.distributeYield(toBN(amount))
    .accountsPartial({
      vaultState: vaultPda,
      vaultTokenAccount: vaultTokensPda,
      adminTokenAccount: getAssociatedTokenAddressSync(TOKEN_MINT, wallet.publicKey),
      feeWallet: feeAccount,
      admin: wallet.publicKey,
    })
    .rpc();
}

export function setLockup(wallet: BrowserWallet, lockupSecs: number): Promise<string> {
  return getProgram(wallet)
    .methods.setLockup(new BN(lockupSecs))
    .accountsPartial({ vaultState: vaultPda, admin: wallet.publicKey })
    .rpc();
}

export function setPerformanceFee(wallet: BrowserWallet, performanceFeeBps: number): Promise<string> {
  return getProgram(wallet)
    .methods.setPerformanceFee(performanceFeeBps)
    .accountsPartial({ vaultState: vaultPda, admin: wallet.publicKey })
    .rpc();
}

export function setStrategist(wallet: BrowserWallet, newStrategist: PublicKey): Promise<string> {
  return getProgram(wallet)
    .methods.setStrategist(newStrategist)
    .accountsPartial({ vaultState: vaultPda, admin: wallet.publicKey })
    .rpc();
}

export function transferAdmin(wallet: BrowserWallet, newAdmin: PublicKey): Promise<string> {
  return getProgram(wallet)
    .methods.transferAdmin(newAdmin)
    .accountsPartial({ vaultState: vaultPda, admin: wallet.publicKey })
    .rpc();
}

