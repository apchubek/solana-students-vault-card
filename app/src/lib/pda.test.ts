import { describe, expect, it } from "vitest";
import { PublicKey } from "@solana/web3.js";
import { PROGRAM_ID } from "../config";
import { cardPdaFor, vaultPdaFor } from "./vault";

const DEMO_MINT = new PublicKey("So11111111111111111111111111111111111111112");
const DEMO_USER = new PublicKey("6g9b7xfbugc8HND1TnveFuqUEwHd45QdV5wSjkanP1sn");

describe("PDA совпадают с теми, что вычисляет контракт", () => {
  it("vault: seeds [vault, token_mint]", () => {
    const [expected] = PublicKey.findProgramAddressSync([Buffer.from("vault"), DEMO_MINT.toBuffer()], PROGRAM_ID);
    expect(vaultPdaFor(DEMO_MINT).toBase58()).toBe(expected.toBase58());
  });

  it("карточка: seeds [user_card, vault, user]", () => {
    const vault = vaultPdaFor(DEMO_MINT);
    const [expected] = PublicKey.findProgramAddressSync(
      [Buffer.from("user_card"), vault.toBuffer(), DEMO_USER.toBuffer()],
      PROGRAM_ID
    );
    expect(cardPdaFor(vault, DEMO_USER).toBase58()).toBe(expected.toBase58());
  });
});

