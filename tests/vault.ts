/**
 * Тесты для Simple Vault на devnet
 *
 * Сценарий:
 *   1. Admin создаёт vault (initialize_vault)
 *   2. Пользователи A и B создают свои карточки (create_user_card)
 *   3. Повторное создание карточки A падает
 *   4. A вносит 100 токенов → 100 shares, B вносит 50 → 50 shares
 *   5. Депозит без карточки и депозит 0 — ошибки
 *   6. A возвращает 50 shares → получает 50 токенов, B выводит всё
 *   7. Вывод 0, вывод больше своих shares и вывод без карточки — ошибки
 */

import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import { createMint, createAccount, mintTo, getAccount } from "@solana/spl-token";
import {
  Connection,
  Keypair,
  PublicKey,
  LAMPORTS_PER_SOL,
  SystemProgram,
  Transaction,
} from "@solana/web3.js";
import { assert } from "chai";
import { SimpleVault } from "../target/types/simple_vault";

// Переводим SOL от admin → pubkey (обходит rate limit devnet airdrop)
async function fundFromAdmin(
  provider: anchor.AnchorProvider,
  admin: Keypair,
  pubkey: PublicKey,
  lamports = 0.05 * LAMPORTS_PER_SOL
) {
  const tx = new Transaction().add(
    SystemProgram.transfer({ fromPubkey: admin.publicKey, toPubkey: pubkey, lamports })
  );
  await provider.sendAndConfirm(tx, [admin]);
}

describe("simple_vault", () => {
  // commitment "confirmed", как в tests/raydium.ts: оба файла делят одну программу из anchor.workspace,
  // и с "processed" созданный здесь токен может быть ещё не виден ноде, через которую идёт вызов программы
  const env = anchor.AnchorProvider.env();
  const provider = new anchor.AnchorProvider(new Connection(env.connection.rpcEndpoint, "confirmed"), env.wallet, {
    commitment: "confirmed",
    preflightCommitment: "confirmed",
  });
  anchor.setProvider(provider);

  const program = anchor.workspace.SimpleVault as Program<SimpleVault>;
  const admin = (provider.wallet as anchor.Wallet).payer;
  const userA = Keypair.generate();
  const userB = Keypair.generate();

  let tokenMint: PublicKey;
  let vaultStatePDA: PublicKey;
  let vaultTokenAccountPDA: PublicKey;
  let shareMintPDA: PublicKey;

  // Токен-аккаунты (токен vault) и share-аккаунты пользователей
  const userC = Keypair.generate(); // без карточки
  const tokenAcc: Record<string, PublicKey> = {};
  const shareAcc: Record<string, PublicKey> = {};
  const UNIT = 1_000_000; // decimals = 6

  const deposit = (user: Keypair, amount: number) =>
    program.methods
      .deposit(new anchor.BN(amount))
      .accounts({
        vaultState: vaultStatePDA,
        userCard: cardPda(user.publicKey),
        vaultTokenAccount: vaultTokenAccountPDA,
        shareMint: shareMintPDA,
        userTokenAccount: tokenAcc[user.publicKey.toBase58()],
        userShareAccount: shareAcc[user.publicKey.toBase58()],
        feeWallet: null,
        user: user.publicKey,
      } as any)
      .signers([user])
      .rpc();

  const withdraw = (user: Keypair, sharesAmount: number) =>
    program.methods
      .withdraw(new anchor.BN(sharesAmount))
      .accounts({
        vaultState: vaultStatePDA,
        userCard: cardPda(user.publicKey),
        vaultTokenAccount: vaultTokenAccountPDA,
        shareMint: shareMintPDA,
        userTokenAccount: tokenAcc[user.publicKey.toBase58()],
        userShareAccount: shareAcc[user.publicKey.toBase58()],
        user: user.publicKey,
      } as any)
      .signers([user])
      .rpc();

  const mustFail = async (fn: () => Promise<string>, msg: string) => {
    let failed = false;
    try {
      await fn();
    } catch {
      failed = true;
    }
    assert.isTrue(failed, msg);
  };

  const cardPda = (user: PublicKey) =>
    PublicKey.findProgramAddressSync(
      [Buffer.from("user_card"), vaultStatePDA.toBuffer(), user.toBuffer()],
      program.programId
    )[0];

  before(async () => {
    await fundFromAdmin(provider, admin, userA.publicKey);
    await fundFromAdmin(provider, admin, userB.publicKey);
    await fundFromAdmin(provider, admin, userC.publicKey);

    tokenMint = await createMint(provider.connection, admin, admin.publicKey, null, 6);

    [vaultStatePDA] = PublicKey.findProgramAddressSync(
      [Buffer.from("vault"), tokenMint.toBuffer()],
      program.programId
    );
    [vaultTokenAccountPDA] = PublicKey.findProgramAddressSync(
      [Buffer.from("vault_tokens"), tokenMint.toBuffer()],
      program.programId
    );
    [shareMintPDA] = PublicKey.findProgramAddressSync(
      [Buffer.from("share_mint"), tokenMint.toBuffer()],
      program.programId
    );
  });

  it("initialize_vault: vault создан", async () => {
    await program.methods
      .initializeVault()
      .accounts({
        vaultState: vaultStatePDA,
        vaultTokenAccount: vaultTokenAccountPDA,
        shareMint: shareMintPDA,
        tokenMint,
        admin: admin.publicKey,
      } as any)
      .rpc();

    const vault = await program.account.vaultState.fetch(vaultStatePDA);
    assert.equal(vault.admin.toBase58(), admin.publicKey.toBase58());
    assert.equal(vault.tokenMint.toBase58(), tokenMint.toBase58());
    assert.equal(vault.shareMint.toBase58(), shareMintPDA.toBase58());
  });

  it("create_user_card: у каждого пользователя своя карточка", async () => {
    for (const user of [userA, userB]) {
      const userCard = cardPda(user.publicKey);
      await program.methods
        .createUserCard()
        .accounts({ vaultState: vaultStatePDA, userCard, user: user.publicKey } as any)
        .signers([user])
        .rpc();

      const card = await program.account.userCard.fetch(userCard);
      assert.equal(card.owner.toBase58(), user.publicKey.toBase58());
      assert.equal(card.vault.toBase58(), vaultStatePDA.toBase58());
    }
    assert.notEqual(cardPda(userA.publicKey).toBase58(), cardPda(userB.publicKey).toBase58());
  });

  it("create_user_card: вторая карточка для того же пользователя — ошибка", async () => {
    let failed = false;
    try {
      await program.methods
        .createUserCard()
        .accounts({
          vaultState: vaultStatePDA,
          userCard: cardPda(userA.publicKey),
          user: userA.publicKey,
        } as any)
        .signers([userA])
        .rpc();
    } catch {
      failed = true;
    }
    assert.isTrue(failed, "повторная карточка должна быть отклонена");
  });

  it("deposit: A вносит 100 токенов → получает 100 shares", async () => {
    // Токен-аккаунты пользователей и стартовые токены
    for (const user of [userA, userB, userC]) {
      const key = user.publicKey.toBase58();
      tokenAcc[key] = await createAccount(provider.connection, admin, tokenMint, user.publicKey);
      shareAcc[key] = await createAccount(provider.connection, admin, shareMintPDA, user.publicKey);
      await mintTo(provider.connection, admin, tokenMint, tokenAcc[key], admin, 1000 * UNIT);
    }

    await deposit(userA, 100 * UNIT);

    const shares = await getAccount(provider.connection, shareAcc[userA.publicKey.toBase58()]);
    assert.equal(shares.amount, BigInt(100 * UNIT));

    const card = await program.account.userCard.fetch(cardPda(userA.publicKey));
    assert.equal(card.deposited.toNumber(), 100 * UNIT);
    assert.equal(card.shares.toNumber(), 100 * UNIT);
  });

  it("deposit: B вносит 50 токенов → получает 50 shares", async () => {
    await deposit(userB, 50 * UNIT);

    const shares = await getAccount(provider.connection, shareAcc[userB.publicKey.toBase58()]);
    assert.equal(shares.amount, BigInt(50 * UNIT));

    const vault = await program.account.vaultState.fetch(vaultStatePDA);
    assert.equal(vault.totalTokens.toNumber(), 150 * UNIT);
    assert.equal(vault.totalShares.toNumber(), 150 * UNIT);

    const vaultTokens = await getAccount(provider.connection, vaultTokenAccountPDA);
    assert.equal(vaultTokens.amount, BigInt(150 * UNIT));
  });

  it("deposit: без карточки — ошибка", async () => {
    let failed = false;
    try {
      await deposit(userC, 10 * UNIT);
    } catch {
      failed = true;
    }
    assert.isTrue(failed, "депозит без карточки должен быть отклонён");
  });

  it("deposit: сумма 0 — ошибка", async () => {
    let failed = false;
    try {
      await deposit(userA, 0);
    } catch {
      failed = true;
    }
    assert.isTrue(failed, "нулевой депозит должен быть отклонён");
  });

  it("withdraw: A возвращает 50 shares → получает 50 токенов", async () => {
    const before = (await getAccount(provider.connection, tokenAcc[userA.publicKey.toBase58()])).amount;

    await withdraw(userA, 50 * UNIT);

    const after = (await getAccount(provider.connection, tokenAcc[userA.publicKey.toBase58()])).amount;
    assert.equal(after - before, BigInt(50 * UNIT));

    const shares = await getAccount(provider.connection, shareAcc[userA.publicKey.toBase58()]);
    assert.equal(shares.amount, BigInt(50 * UNIT));

    const vault = await program.account.vaultState.fetch(vaultStatePDA);
    assert.equal(vault.totalTokens.toNumber(), 100 * UNIT);
    assert.equal(vault.totalShares.toNumber(), 100 * UNIT);

    const card = await program.account.userCard.fetch(cardPda(userA.publicKey));
    assert.equal(card.deposited.toNumber(), 50 * UNIT);
    assert.equal(card.shares.toNumber(), 50 * UNIT);
  });

  it("withdraw: B выводит всё → shares сожжены, токены возвращены", async () => {
    await withdraw(userB, 50 * UNIT);

    const tokens = await getAccount(provider.connection, tokenAcc[userB.publicKey.toBase58()]);
    assert.equal(tokens.amount, BigInt(1000 * UNIT)); // отдал 50, получил 50
    const shares = await getAccount(provider.connection, shareAcc[userB.publicKey.toBase58()]);
    assert.equal(shares.amount, BigInt(0));

    const vault = await program.account.vaultState.fetch(vaultStatePDA);
    assert.equal(vault.totalTokens.toNumber(), 50 * UNIT);
    assert.equal(vault.totalShares.toNumber(), 50 * UNIT);
  });

  it("withdraw: сумма 0 — ошибка", async () => {
    await mustFail(() => withdraw(userA, 0), "нулевой вывод должен быть отклонён");
  });

  it("withdraw: больше своих shares — ошибка", async () => {
    await mustFail(() => withdraw(userA, 51 * UNIT), "нельзя вывести больше своих shares");
  });

  it("withdraw: без карточки — ошибка", async () => {
    await mustFail(() => withdraw(userC, 1 * UNIT), "вывод без карточки должен быть отклонён");
  });

  describe("Задания для практики: комиссия 1%, пауза, мин. депозит, 3 юзера, withdraw_all, close_user_card", () => {
    let mint2: PublicKey;
    let vault2: PublicKey;
    let vaultToken2: PublicKey;
    let shareMint2: PublicKey;
    let feeWalletAcc: PublicKey;

    const u1 = Keypair.generate();
    const u2 = Keypair.generate();
    const u3 = Keypair.generate();
    const uToken: Record<string, PublicKey> = {};
    const uShare: Record<string, PublicKey> = {};

    const card2 = (user: PublicKey) =>
      PublicKey.findProgramAddressSync(
        [Buffer.from("user_card"), vault2.toBuffer(), user.toBuffer()],
        program.programId
      )[0];

    before(async () => {
      for (const u of [u1, u2, u3]) {
        await fundFromAdmin(provider, admin, u.publicKey);
      }
      mint2 = await createMint(provider.connection, admin, admin.publicKey, null, 6);
      [vault2] = PublicKey.findProgramAddressSync([Buffer.from("vault"), mint2.toBuffer()], program.programId);
      [vaultToken2] = PublicKey.findProgramAddressSync([Buffer.from("vault_tokens"), mint2.toBuffer()], program.programId);
      [shareMint2] = PublicKey.findProgramAddressSync([Buffer.from("share_mint"), mint2.toBuffer()], program.programId);

      await program.methods
        .initializeVault()
        .accounts({
          vaultState: vault2,
          vaultTokenAccount: vaultToken2,
          shareMint: shareMint2,
          tokenMint: mint2,
          admin: admin.publicKey,
        } as any)
        .rpc();

      feeWalletAcc = await createAccount(provider.connection, admin, mint2, admin.publicKey);
      await program.methods.setFeeWallet(feeWalletAcc).accounts({ vaultState: vault2, admin: admin.publicKey } as any).rpc();
      await program.methods
        .setDepositConfig(100, new anchor.BN(10 * UNIT), false)
        .accounts({ vaultState: vault2, admin: admin.publicKey } as any)
        .rpc();

      for (const u of [u1, u2, u3]) {
        const k = u.publicKey.toBase58();
        uToken[k] = await createAccount(provider.connection, admin, mint2, u.publicKey);
        uShare[k] = await createAccount(provider.connection, admin, shareMint2, u.publicKey);
        await mintTo(provider.connection, admin, mint2, uToken[k], admin, 1000 * UNIT);
        await program.methods
          .createUserCard()
          .accounts({ vaultState: vault2, userCard: card2(u.publicKey), user: u.publicKey } as any)
          .signers([u])
          .rpc();
      }
    });

    const deposit2 = (u: Keypair, amount: number) =>
      program.methods
        .deposit(new anchor.BN(amount))
        .accounts({
          vaultState: vault2,
          userCard: card2(u.publicKey),
          vaultTokenAccount: vaultToken2,
          shareMint: shareMint2,
          userTokenAccount: uToken[u.publicKey.toBase58()],
          userShareAccount: uShare[u.publicKey.toBase58()],
          feeWallet: feeWalletAcc,
          user: u.publicKey,
        } as any)
        .signers([u])
        .rpc();

    it("минимальный депозит: меньше 10 токенов — ошибка", async () => {
      await mustFail(() => deposit2(u1, 5 * UNIT), "депозит ниже min_deposit должен быть отклонён");
    });

    it("пауза: не-админ не может ставить на паузу, на паузе депозит отклонён", async () => {
      await mustFail(
        () => program.methods.setPaused(true).accounts({ vaultState: vault2, admin: u1.publicKey } as any).signers([u1]).rpc(),
        "не-админ не может ставить на паузу"
      );
      await program.methods.setPaused(true).accounts({ vaultState: vault2, admin: admin.publicKey } as any).rpc();
      await mustFail(() => deposit2(u1, 100 * UNIT), "депозит на паузе должен быть отклонён");
      await program.methods.setPaused(false).accounts({ vaultState: vault2, admin: admin.publicKey } as any).rpc();
    });

    it("3 пользователя вносят разные суммы с 1% комиссией, затем все выводят и закрывают карточки", async () => {
      await deposit2(u1, 100 * UNIT); // net 99, fee 1
      await deposit2(u2, 200 * UNIT); // net 198, fee 2
      await deposit2(u3, 300 * UNIT); // net 297, fee 3

      const feeBal = await getAccount(provider.connection, feeWalletAcc);
      assert.equal(feeBal.amount, BigInt(6 * UNIT));

      let vault = await program.account.vaultState.fetch(vault2);
      assert.equal(vault.totalTokens.toNumber(), 594 * UNIT);
      assert.equal(vault.totalShares.toNumber(), 594 * UNIT);
      assert.equal(vault.feesCollectedA.toNumber(), 6 * UNIT);

      // Попытка закрыть карточку с shares должна упасть
      await mustFail(
        () =>
          program.methods
            .closeUserCard()
            .accounts({ vaultState: vault2, userCard: card2(u1.publicKey), user: u1.publicKey } as any)
            .signers([u1])
            .rpc(),
        "нельзя закрыть карточку, пока есть shares"
      );

      // Все трое выводят всё через withdrawAll
      for (const u of [u1, u2, u3]) {
        const k = u.publicKey.toBase58();
        await program.methods
          .withdrawAll()
          .accounts({
            vaultState: vault2,
            userCard: card2(u.publicKey),
            vaultTokenAccount: vaultToken2,
            shareMint: shareMint2,
            userTokenAccount: uToken[k],
            userShareAccount: uShare[k],
            user: u.publicKey,
          } as any)
          .signers([u])
          .rpc();

        // После полного вывода закрываем карточку и возвращаем ренту
        await program.methods
          .closeUserCard()
          .accounts({ vaultState: vault2, userCard: card2(u.publicKey), user: u.publicKey } as any)
          .signers([u])
          .rpc();
        const closedCard = await provider.connection.getAccountInfo(card2(u.publicKey));
        assert.isNull(closedCard, "карточка должна быть закрыта");
      }

      vault = await program.account.vaultState.fetch(vault2);
      assert.equal(vault.totalTokens.toNumber(), 0);
      assert.equal(vault.totalShares.toNumber(), 0);
      const vaultTokenBal = await getAccount(provider.connection, vaultToken2);
      assert.equal(vaultTokenBal.amount, BigInt(0));
    });

    it("distribute_yield: начисление доходности увеличивает стоимость shares (+25%)", async () => {
      await program.methods
        .setDepositConfig(0, new anchor.BN(0), false)
        .accounts({ vaultState: vault2, admin: admin.publicKey } as any)
        .rpc();

      await program.methods
        .createUserCard()
        .accounts({ vaultState: vault2, userCard: card2(u1.publicKey), user: u1.publicKey } as any)
        .signers([u1])
        .rpc();

      await deposit2(u1, 100 * UNIT);

      const adminYieldAcc = feeWalletAcc;
      await mintTo(provider.connection, admin, mint2, adminYieldAcc, admin, 25 * UNIT);

      await mustFail(
        () =>
          program.methods
            .distributeYield(new anchor.BN(25 * UNIT))
            .accounts({
              vaultState: vault2,
              vaultTokenAccount: vaultToken2,
              adminTokenAccount: uToken[u1.publicKey.toBase58()],
              feeWallet: null,
              admin: u1.publicKey,
            } as any)
            .signers([u1])
            .rpc(),
        "не-админ не может начислять доходность"
      );

      await program.methods
        .distributeYield(new anchor.BN(25 * UNIT))
        .accounts({
          vaultState: vault2,
          vaultTokenAccount: vaultToken2,
          adminTokenAccount: adminYieldAcc,
          feeWallet: null,
          admin: admin.publicKey,
        } as any)
        .rpc();

      const vaultAfterYield = await program.account.vaultState.fetch(vault2);
      assert.equal(vaultAfterYield.totalTokens.toNumber(), 125 * UNIT);
      assert.equal(vaultAfterYield.totalShares.toNumber(), 100 * UNIT);

      const balBefore = (await getAccount(provider.connection, uToken[u1.publicKey.toBase58()])).amount;
      await program.methods
        .withdrawAll()
        .accounts({
          vaultState: vault2,
          userCard: card2(u1.publicKey),
          vaultTokenAccount: vaultToken2,
          shareMint: shareMint2,
          userTokenAccount: uToken[u1.publicKey.toBase58()],
          userShareAccount: uShare[u1.publicKey.toBase58()],
          user: u1.publicKey,
        } as any)
        .signers([u1])
        .rpc();
      const balAfter = (await getAccount(provider.connection, uToken[u1.publicKey.toBase58()])).amount;
      assert.equal(balAfter - balBefore, BigInt(125 * UNIT));
    });

    it("Cooldown/Lockup (set_lockup): блокирует мгновенный вывод после депозита", async () => {
      await program.methods
        .setLockup(new anchor.BN(120))
        .accounts({ vaultState: vault2, admin: admin.publicKey } as any)
        .rpc();

      await deposit2(u1, 50 * UNIT);

      await mustFail(
        () =>
          program.methods
            .withdrawAll()
            .accounts({
              vaultState: vault2,
              userCard: card2(u1.publicKey),
              vaultTokenAccount: vaultToken2,
              shareMint: shareMint2,
              userTokenAccount: uToken[u1.publicKey.toBase58()],
              userShareAccount: uShare[u1.publicKey.toBase58()],
              user: u1.publicKey,
            } as any)
            .signers([u1])
            .rpc(),
        "вывод сразу после депозита при lockup=120s должен падать с WithdrawLocked"
      );

      // Снимаем lockup и выводим обратно
      await program.methods
        .setLockup(new anchor.BN(0))
        .accounts({ vaultState: vault2, admin: admin.publicKey } as any)
        .rpc();

      await program.methods
        .withdrawAll()
        .accounts({
          vaultState: vault2,
          userCard: card2(u1.publicKey),
          vaultTokenAccount: vaultToken2,
          shareMint: shareMint2,
          userTokenAccount: uToken[u1.publicKey.toBase58()],
          userShareAccount: uShare[u1.publicKey.toBase58()],
          user: u1.publicKey,
        } as any)
        .signers([u1])
        .rpc();
    });

    it("Performance Fee + Strategist + transfer_admin: разделение ролей и смена админа", async () => {
      const strategist = u2;
      const newAdmin = u3;

      // Назначаем Performance Fee 10% (1000 bps) и отдельного стратега
      await program.methods
        .setPerformanceFee(1000)
        .accounts({ vaultState: vault2, admin: admin.publicKey } as any)
        .rpc();
      await program.methods
        .setStrategist(strategist.publicKey)
        .accounts({ vaultState: vault2, admin: admin.publicKey } as any)
        .rpc();

      // Стратег НЕ может менять fee_wallet или паузу
      await mustFail(
        () =>
          program.methods
            .setPaused(true)
            .accounts({ vaultState: vault2, admin: strategist.publicKey } as any)
            .signers([strategist])
            .rpc(),
        "strategist не может ставить vault на паузу"
      );
      await mustFail(
        () =>
          program.methods
            .setFeeWallet(uToken[strategist.publicKey.toBase58()])
            .accounts({ vaultState: vault2, admin: strategist.publicKey } as any)
            .signers([strategist])
            .rpc(),
        "strategist не может менять fee_wallet"
      );

      // Стратег МОЖЕТ распределять доходность; 10% уходит на fee_wallet, 90% в vault
      await deposit2(u1, 100 * UNIT);
      await mintTo(provider.connection, admin, mint2, uToken[strategist.publicKey.toBase58()], admin, 50 * UNIT);

      const feeBefore = (await getAccount(provider.connection, feeWalletAcc)).amount;
      await program.methods
        .distributeYield(new anchor.BN(50 * UNIT))
        .accounts({
          vaultState: vault2,
          vaultTokenAccount: vaultToken2,
          adminTokenAccount: uToken[strategist.publicKey.toBase58()],
          feeWallet: feeWalletAcc,
          admin: strategist.publicKey,
        } as any)
        .signers([strategist])
        .rpc();

      const feeAfter = (await getAccount(provider.connection, feeWalletAcc)).amount;
      assert.equal(feeAfter - feeBefore, BigInt(5 * UNIT), "10% performance fee должно уйти на fee_wallet");

      const vaultAfter = await program.account.vaultState.fetch(vault2);
      assert.equal(vaultAfter.totalTokens.toNumber(), 145 * UNIT, "90% (+45) должно попасть в vault");

      // transfer_admin: передаём права новому админу и проверяем, что старый потерял права
      await program.methods
        .transferAdmin(newAdmin.publicKey)
        .accounts({ vaultState: vault2, admin: admin.publicKey } as any)
        .rpc();

      await mustFail(
        () =>
          program.methods
            .setPaused(true)
            .accounts({ vaultState: vault2, admin: admin.publicKey } as any)
            .rpc(),
        "старый админ больше не может управлять vault"
      );

      // Новый админ управляет vault и возвращает права обратно
      await program.methods
        .setPerformanceFee(0)
        .accounts({ vaultState: vault2, admin: newAdmin.publicKey } as any)
        .signers([newAdmin])
        .rpc();
      await program.methods
        .transferAdmin(admin.publicKey)
        .accounts({ vaultState: vault2, admin: newAdmin.publicKey } as any)
        .signers([newAdmin])
        .rpc();
    });
  });
});
