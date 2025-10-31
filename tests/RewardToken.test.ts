import { describe, it, expect, beforeEach } from "vitest";
import { Cl, ClarityType } from "@stacks/transactions";

interface LockInfo {
  amount: bigint;
  unlockHeight: bigint;
  lockedBy: string;
}

interface Result<T> {
  type: ClarityType;
  value: T;
}

class RewardTokenMock {
  state: {
    balances: Map<string, bigint>;
    totalSupply: bigint;
    totalMinted: bigint;
    maxSupply: bigint;
    owner: string;
    minter: string;
    locked: boolean;
    locks: Map<string, LockInfo>;
  } = {
    balances: new Map(),
    totalSupply: BigInt(0),
    totalMinted: BigInt(0),
    maxSupply: BigInt(1_000_000_000_000),
    owner: "ST1OWNER",
    minter: "ST1CONTRACT",
    locked: false,
    locks: new Map(),
  };

  caller: string = "ST1CALLER";
  contractAddress: string = "ST1CONTRACT";
  blockHeight: bigint = BigInt(100);

  constructor() {
    this.reset();
  }

  reset() {
    this.state = {
      balances: new Map(),
      totalSupply: BigInt(0),
      totalMinted: BigInt(0),
      maxSupply: BigInt(1_000_000_000_000),
      owner: "ST1OWNER",
      minter: this.contractAddress,
      locked: false,
      locks: new Map(),
    };
    this.caller = "ST1CALLER";
    this.blockHeight = BigInt(100);
  }

  private assertOwner(): Result<boolean> {
    return this.caller === this.state.owner
      ? { type: ClarityType.BoolTrue, value: true }
      : { type: ClarityType.ResponseErr, value: BigInt(107) };
  }

  private assertMinter(): Result<boolean> {
    return this.caller === this.state.minter
      ? { type: ClarityType.BoolTrue, value: true }
      : { type: ClarityType.ResponseErr, value: BigInt(100) };
  }

  private assertNotLocked(): Result<boolean> {
    return !this.state.locked
      ? { type: ClarityType.BoolTrue, value: true }
      : { type: ClarityType.ResponseErr, value: BigInt(106) };
  }

  private assertValidAmount(amount: bigint): Result<boolean> {
    return amount > BigInt(0)
      ? { type: ClarityType.BoolTrue, value: true }
      : { type: ClarityType.ResponseErr, value: BigInt(105) };
  }

  private assertSupplyCap(amount: bigint): Result<boolean> {
    return this.state.totalMinted + amount <= this.state.maxSupply
      ? { type: ClarityType.BoolTrue, value: true }
      : { type: ClarityType.ResponseErr, value: BigInt(102) };
  }

  getBalance(account: string): Result<bigint> {
    return {
      type: ClarityType.ResponseOk,
      value: this.state.balances.get(account) || BigInt(0),
    };
  }

  getTotalSupply(): Result<bigint> {
    return { type: ClarityType.ResponseOk, value: this.state.totalSupply };
  }

  getTotalMinted(): Result<bigint> {
    return { type: ClarityType.ResponseOk, value: this.state.totalMinted };
  }

  getMaxSupply(): Result<bigint> {
    return { type: ClarityType.ResponseOk, value: this.state.maxSupply };
  }

  isTokenLocked(): Result<boolean> {
    return { type: ClarityType.ResponseOk, value: this.state.locked };
  }

  getLockInfo(account: string): Result<LockInfo | null> {
    const lock = this.state.locks.get(account);
    return lock
      ? {
          type: ClarityType.ResponseOk,
          value: {
            amount: lock.amount,
            unlockHeight: lock.unlockHeight,
            lockedBy: lock.lockedBy,
          },
        }
      : { type: ClarityType.ResponseErr, value: BigInt(113) };
  }

  transfer(amount: bigint, sender: string, recipient: string): Result<boolean> {
    if (this.caller !== sender) return { type: ClarityType.ResponseErr, value: BigInt(100) };
    const balance = this.state.balances.get(sender) || BigInt(0);
    if (balance < amount) return { type: ClarityType.ResponseErr, value: BigInt(101) };
    if (this.state.locked) return { type: ClarityType.ResponseErr, value: BigInt(106) };

    this.state.balances.set(sender, balance - amount);
    this.state.balances.set(recipient, (this.state.balances.get(recipient) || BigInt(0)) + amount);
    return { type: ClarityType.ResponseOk, value: true };
  }

  mint(amount: bigint, recipient: string): Result<boolean> {
    const minterCheck = this.assertMinter();
    if (minterCheck.type === ClarityType.ResponseErr) return minterCheck;
    const lockedCheck = this.assertNotLocked();
    if (lockedCheck.type === ClarityType.ResponseErr) return lockedCheck;
    const amountCheck = this.assertValidAmount(amount);
    if (amountCheck.type === ClarityType.ResponseErr) return amountCheck;
    const capCheck = this.assertSupplyCap(amount);
    if (capCheck.type === ClarityType.ResponseErr) return capCheck;

    this.state.balances.set(recipient, (this.state.balances.get(recipient) || BigInt(0)) + amount);
    this.state.totalSupply += amount;
    this.state.totalMinted += amount;
    return { type: ClarityType.ResponseOk, value: true };
  }

  burn(amount: bigint, sender: string): Result<boolean> {
    if (this.caller !== sender) return { type: ClarityType.ResponseErr, value: BigInt(100) };
    const balance = this.state.balances.get(sender) || BigInt(0);
    if (balance < amount) return { type: ClarityType.ResponseErr, value: BigInt(104) };

    this.state.balances.set(sender, balance - amount);
    this.state.totalSupply -= amount;
    return { type: ClarityType.ResponseOk, value: true };
  }

  lockToken(amount: bigint, unlockHeight: bigint): Result<boolean> {
    const sender = this.caller;
    const balance = this.state.balances.get(sender) || BigInt(0);
    if (this.state.locks.has(sender)) return { type: ClarityType.ResponseErr, value: BigInt(115) };
    if (balance < amount) return { type: ClarityType.ResponseErr, value: BigInt(101) };
    if (unlockHeight <= this.blockHeight) return { type: ClarityType.ResponseErr, value: BigInt(112) };

    this.state.balances.set(sender, balance - amount);
    this.state.balances.set(this.contractAddress, (this.state.balances.get(this.contractAddress) || BigInt(0)) + amount);
    this.state.locks.set(sender, { amount, unlockHeight, lockedBy: sender });
    return { type: ClarityType.ResponseOk, value: true };
  }

  unlockToken(): Result<boolean> {
    const sender = this.caller;
    const lock = this.state.locks.get(sender);
    if (!lock) return { type: ClarityType.ResponseErr, value: BigInt(113) };
    if (lock.lockedBy !== sender) return { type: ClarityType.ResponseErr, value: BigInt(114) };
    if (this.blockHeight < lock.unlockHeight) return { type: ClarityType.ResponseErr, value: BigInt(113) };

    this.state.locks.delete(sender);
    const contractBal = this.state.balances.get(this.contractAddress) || BigInt(0);
    this.state.balances.set(this.contractAddress, contractBal - lock.amount);
    this.state.balances.set(sender, (this.state.balances.get(sender) || BigInt(0)) + lock.amount);
    return { type: ClarityType.ResponseOk, value: true };
  }

  transferOwnership(newOwner: string): Result<boolean> {
    const ownerCheck = this.assertOwner();
    if (ownerCheck.type === ClarityType.ResponseErr) return ownerCheck;
    this.state.owner = newOwner;
    return { type: ClarityType.ResponseOk, value: true };
  }

  setMinter(newMinter: string): Result<boolean> {
    const ownerCheck = this.assertOwner();
    if (ownerCheck.type === ClarityType.ResponseErr) return ownerCheck;
    if (newMinter === this.contractAddress) return { type: ClarityType.ResponseErr, value: BigInt(103) };
    this.state.minter = newMinter;
    return { type: ClarityType.ResponseOk, value: true };
  }

  lockTokenPermanently(): Result<boolean> {
    const ownerCheck = this.assertOwner();
    if (ownerCheck.type === ClarityType.ResponseErr) return ownerCheck;
    this.state.locked = true;
    return { type: ClarityType.ResponseOk, value: true };
  }

  updateMaxSupply(newMax: bigint): Result<boolean> {
    const ownerCheck = this.assertOwner();
    if (ownerCheck.type === ClarityType.ResponseErr) return ownerCheck;
    if (newMax < this.state.totalMinted) return { type: ClarityType.ResponseErr, value: BigInt(102) };
    this.state.maxSupply = newMax;
    return { type: ClarityType.ResponseOk, value: true };
  }

  rescueTokens(amount: bigint, recipient: string): Result<boolean> {
    const ownerCheck = this.assertOwner();
    if (ownerCheck.type === ClarityType.ResponseErr) return ownerCheck;
    const contractBal = this.state.balances.get(this.contractAddress) || BigInt(0);
    if (contractBal < amount) return { type: ClarityType.ResponseErr, value: BigInt(101) };
    this.state.balances.set(this.contractAddress, contractBal - amount);
    this.state.balances.set(recipient, (this.state.balances.get(recipient) || BigInt(0)) + amount);
    return { type: ClarityType.ResponseOk, value: true };
  }
}

describe("RewardToken", () => {
  let token: RewardTokenMock;

  beforeEach(() => {
    token = new RewardTokenMock();
    token.reset();
  });

  it("mints tokens successfully", () => {
    token.caller = token.state.minter;
    const result = token.mint(BigInt(1000), "ST1RECIPIENT");
    expect(result.type).toBe(ClarityType.ResponseOk);
    expect(token.getBalance("ST1RECIPIENT").value).toBe(BigInt(1000));
    expect(token.getTotalMinted().value).toBe(BigInt(1000));
  });

  it("rejects mint by non-minter", () => {
    token.caller = "ST1HACKER";
    const result = token.mint(BigInt(1000), "ST1RECIPIENT");
    expect(result.type).toBe(ClarityType.ResponseErr);
    expect(result.value).toBe(BigInt(100));
  });

  it("transfers tokens successfully", () => {
    token.caller = token.state.minter;
    token.mint(BigInt(1000), "ST1SENDER");
    token.caller = "ST1SENDER";
    const result = token.transfer(BigInt(500), "ST1SENDER", "ST1RECIPIENT");
    expect(result.type).toBe(ClarityType.ResponseOk);
    expect(token.getBalance("ST1RECIPIENT").value).toBe(BigInt(500));
  });

  it("rejects transfer when token is locked", () => {
    token.caller = token.state.minter;
    token.mint(BigInt(1000), "ST1SENDER");
    token.caller = token.state.owner;
    token.lockTokenPermanently();
    token.caller = "ST1SENDER";
    const result = token.transfer(BigInt(100), "ST1SENDER", "ST1RECIPIENT");
    expect(result.type).toBe(ClarityType.ResponseErr);
    expect(result.value).toBe(BigInt(106));
  });

  it("locks and unlocks tokens", () => {
    token.caller = token.state.minter;
    token.mint(BigInt(1000), "ST1USER");
    token.caller = "ST1USER";
    token.lockToken(BigInt(400), BigInt(150));
    expect(token.getBalance("ST1USER").value).toBe(BigInt(600));
    expect(token.getBalance(token.contractAddress).value).toBe(BigInt(400));

    token.blockHeight = BigInt(160);
    const unlock = token.unlockToken();
    expect(unlock.type).toBe(ClarityType.ResponseOk);
    expect(token.getBalance("ST1USER").value).toBe(BigInt(1000));
  });

  it("rejects unlock before unlock height", () => {
    token.caller = token.state.minter;
    token.mint(BigInt(1000), "ST1USER");
    token.caller = "ST1USER";
    token.lockToken(BigInt(400), BigInt(200));
    token.blockHeight = BigInt(150);
    const result = token.unlockToken();
    expect(result.type).toBe(ClarityType.ResponseErr);
    expect(result.value).toBe(BigInt(113));
  });

  it("transfers ownership", () => {
    token.caller = token.state.owner;
    const result = token.transferOwnership("ST1NEOWNER");
    expect(result.type).toBe(ClarityType.ResponseOk);
    expect(token.state.owner).toBe("ST1NEOWNER");
  });

  it("sets new minter", () => {
    token.caller = token.state.owner;
    const result = token.setMinter("ST1NEWMINTER");
    expect(result.type).toBe(ClarityType.ResponseOk);
    expect(token.state.minter).toBe("ST1NEWMINTER");
  });

  it("rescues stuck tokens", () => {
    token.caller = token.state.minter;
    token.mint(BigInt(1000), token.contractAddress);
    token.caller = token.state.owner;
    const result = token.rescueTokens(BigInt(500), "ST1RECIPIENT");
    expect(result.type).toBe(ClarityType.ResponseOk);
    expect(token.getBalance("ST1RECIPIENT").value).toBe(BigInt(500));
  });

  it("enforces max supply cap", () => {
    token.caller = token.state.owner;
    token.updateMaxSupply(BigInt(1500));
    token.caller = token.state.minter;
    token.mint(BigInt(1000), "ST1USER");
    const result = token.mint(BigInt(1000), "ST1USER");
    expect(result.type).toBe(ClarityType.ResponseErr);
    expect(result.value).toBe(BigInt(102));
  });
});