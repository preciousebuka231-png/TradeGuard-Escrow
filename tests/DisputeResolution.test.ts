// tests/DisputeResolution.test.ts
import { describe, it, expect, beforeEach, vi } from "vitest";
import { Cl, ClarityType } from "@stacks/transactions";

const ERR_NOT_AUTHORIZED = 100;
const ERR_DISPUTE_NOT_FOUND = 106;
const ERR_DISPUTE_ALREADY_RESOLVED = 107;
const ERR_VOTING_NOT_STARTED = 108;
const ERR_VOTING_NOT_ENDED = 109;
const ERR_INSUFFICIENT_STAKE = 110;
const ERR_ALREADY_VOTED = 111;
const ERR_ESCROW_NOT_DISPUTED = 113;
const ERR_INVALID_REASON = 116;
const ERR_CONTRACT_NOT_INITIALIZED = 117;
const ERR_QUORUM_NOT_MET = 118;
const ERR_TIE_RESOLUTION = 119;

interface Dispute {
  "escrow-id": bigint;
  "escrow-contract": string;
  initiator: string;
  reason: string;
  "start-height": bigint;
  "end-height": bigint;
  "votes-buyer": bigint;
  "votes-seller": bigint;
  "total-stake-buyer": bigint;
  "total-stake-seller": bigint;
  resolved: boolean;
  winner: { type: ClarityType; value: string } | null;
  "resolution-timestamp": { type: ClarityType; value: bigint } | null;
  "total-voters": bigint;
}

interface Vote {
  "vote-for-buyer": boolean;
  stake: bigint;
}

class DisputeResolutionMock {
  state: {
    nextDisputeId: bigint;
    resolutionFee: bigint;
    minStakeToVote: bigint;
    defaultVotingPeriod: bigint;
    quorumThreshold: bigint;
    admin: string;
    initialized: boolean;
    disputes: Map<bigint, Dispute>;
    votes: Map<string, Vote>;
    arbitrators: Set<string>;
    stxTransfers: Array<{ amount: bigint; from: string; to: string }>;
    rewardTokenBalance: Map<string, bigint>;
  };
  blockHeight: bigint = 100n;
  caller: string = "ST1ADMIN";

  constructor() {
    this.reset();
  }

  reset() {
    this.state = {
      nextDisputeId: 0n,
      resolutionFee: 500n,
      minStakeToVote: 1000n,
      defaultVotingPeriod: 720n,
      quorumThreshold: 60n,
      admin: "ST1ADMIN",
      initialized: false,
      disputes: new Map(),
      votes: new Map(),
      arbitrators: new Set(),
      stxTransfers: [],
      rewardTokenBalance: new Map(),
    };
    this.blockHeight = 100n;
    this.caller = "ST1ADMIN";
  }

  initializeContract(): { ok: boolean; value: boolean } {
    if (this.state.initialized) return { ok: false, value: false };
    this.state.initialized = true;
    return { ok: true, value: true };
  }

  setAdmin(newAdmin: string): { ok: boolean; value: boolean } {
    if (!this.state.initialized || this.caller !== this.state.admin) return { ok: false, value: false };
    this.state.admin = newAdmin;
    return { ok: true, value: true };
  }

  setResolutionFee(fee: bigint): { ok: boolean; value: boolean } {
    if (!this.state.initialized || this.caller !== this.state.admin) return { ok: false, value: false };
    if (fee <= 0n) return { ok: false, value: false };
    this.state.resolutionFee = fee;
    return { ok: true, value: true };
  }

  setMinStake(stake: bigint): { ok: boolean; value: boolean } {
    if (!this.state.initialized || this.caller !== this.state.admin) return { ok: false, value: false };
    if (stake <= 0n) return { ok: false, value: false };
    this.state.minStakeToVote = stake;
    return { ok: true, value: true };
  }

  setVotingPeriod(period: bigint): { ok: boolean; value: boolean } {
    if (!this.state.initialized || this.caller !== this.state.admin) return { ok: false, value: false };
    if (period < 144n || period > 10080n) return { ok: false, value: false };
    this.state.defaultVotingPeriod = period;
    return { ok: true, value: true };
  }

  setQuorum(threshold: bigint): { ok: boolean; value: boolean } {
    if (!this.state.initialized || this.caller !== this.state.admin) return { ok: false, value: false };
    if (threshold < 50n || threshold > 90n) return { ok: false, value: false };
    this.state.quorumThreshold = threshold;
    return { ok: true, value: true };
  }

  registerArbitrator(user: string): { ok: boolean; value: boolean } {
    if (!this.state.initialized || this.caller !== this.state.admin) return { ok: false, value: false };
    this.state.arbitrators.add(user);
    return { ok: true, value: true };
  }

  initiateDispute(
    escrowId: bigint,
    escrowContract: string,
    reason: string,
    votingPeriod: bigint | null
  ): { ok: boolean; value: bigint | number } {
    if (!this.state.initialized) return { ok: false, value: ERR_CONTRACT_NOT_INITIALIZED };
    if (reason.length === 0 || reason.length > 256) return { ok: false, value: ERR_INVALID_REASON };
    const period = votingPeriod ?? this.state.defaultVotingPeriod;
    if (period < 144n || period > 10080n) return { ok: false, value: 103 };
    this.state.stxTransfers.push({ amount: this.state.resolutionFee, from: this.caller, to: "contract" });

    const id = this.state.nextDisputeId;
    const start = this.blockHeight;
    const end = start + period;

    this.state.disputes.set(id, {
      "escrow-id": escrowId,
      "escrow-contract": escrowContract,
      initiator: this.caller,
      reason,
      "start-height": start,
      "end-height": end,
      "votes-buyer": 0n,
      "votes-seller": 0n,
      "total-stake-buyer": 0n,
      "total-stake-seller": 0n,
      resolved: false,
      winner: null,
      "resolution-timestamp": null,
      "total-voters": 0n,
    });

    this.state.nextDisputeId += 1n;
    return { ok: true, value: id };
  }

  castVote(disputeId: bigint, voteForBuyer: boolean, stakeAmount: bigint): { ok: boolean; value: boolean } {
    const dispute = this.state.disputes.get(disputeId);
    if (!dispute) return { ok: false, value: false };
    if (dispute.resolved) return { ok: false, value: false };
    if (this.blockHeight < dispute["start-height"]) return { ok: false, value: false };
    if (this.blockHeight > dispute["end-height"]) return { ok: false, value: false };
    if (stakeAmount < this.state.minStakeToVote) return { ok: false, value: false };

    const voteKey = `${disputeId}-${this.caller}`;
    if (this.state.votes.has(voteKey)) return { ok: false, value: false };

    const balance = this.state.rewardTokenBalance.get(this.caller) ?? 0n;
    if (balance < stakeAmount) return { ok: false, value: false };

    this.state.rewardTokenBalance.set(this.caller, balance - stakeAmount);
    this.state.rewardTokenBalance.set("contract", (this.state.rewardTokenBalance.get("contract") ?? 0n) + stakeAmount);

    this.state.votes.set(voteKey, { "vote-for-buyer": voteForBuyer, stake: stakeAmount });

    if (voteForBuyer) {
      dispute["votes-buyer"] += 1n;
      dispute["total-stake-buyer"] += stakeAmount;
      dispute["total-voters"] += 1n;
    } else {
      dispute["votes-seller"] += 1n;
      dispute["total-stake-seller"] += stakeAmount;
      dispute["total-voters"] += 1n;
    }

    return { ok: true, value: true };
  }

  resolveDispute(disputeId: bigint): { ok: boolean; value: string } {
    const dispute = this.state.disputes.get(disputeId);
    if (!dispute) return { ok: false, value: "" };
    if (dispute.resolved) return { ok: false, value: "" };
    if (this.blockHeight <= dispute["end-height"]) return { ok: false, value: "" };
    if (this.caller !== this.state.admin && !this.state.arbitrators.has(this.caller)) {
      return { ok: false, value: "" };
    }

    const total = dispute["total-stake-buyer"] + dispute["total-stake-seller"];
    const buyerPct = total > 0n ? Number(dispute["total-stake-buyer"] * 100n / total) : 0;
    const quorumMet = buyerPct >= Number(this.state.quorumThreshold);

    let winner = "none";
    if (quorumMet && dispute["total-stake-buyer"] > dispute["total-stake-seller"]) winner = "buyer";
    if (quorumMet && dispute["total-stake-seller"] > dispute["total-stake-buyer"]) winner = "seller";

    dispute.resolved = true;
    dispute.winner = { type: ClarityType.OptionalSome, value: winner };
    dispute["resolution-timestamp"] = { type: ClarityType.OptionalSome, value: this.blockHeight };

    return { ok: true, value: winner };
  }

  getDispute(id: bigint): Dispute | null {
    return this.state.disputes.get(id) ?? null;
  }

  setRewardTokenBalance(user: string, amount: bigint) {
    this.state.rewardTokenBalance.set(user, amount);
  }

  advanceBlocks(n: bigint) {
    this.blockHeight += n;
  }

  setCaller(caller: string) {
    this.caller = caller;
  }
}

const mockEscrowContract = {
  getEscrow: vi.fn().mockReturnValue({ status: "disputed" }),
  releaseFunds: vi.fn().mockResolvedValue(true),
};

vi.mock("./EscrowContract.clar", () => mockEscrowContract);

describe("DisputeResolution", () => {
  let mock: DisputeResolutionMock;

  beforeEach(() => {
    mock = new DisputeResolutionMock();
    mock.reset();
    mock.initializeContract();
    mock.setRewardTokenBalance("ST1VOTER1", 20000n);
    mock.setRewardTokenBalance("ST1VOTER2", 30000n);
    mock.setRewardTokenBalance("ST1VOTER3", 25000n);
    mock.setRewardTokenBalance("ST1VOTER4", 15000n);
  });

  it("initiates dispute with custom voting period", () => {
    const result = mock.initiateDispute(1n, "ST2ESCROW", "Late delivery", 1440n);
    expect(result.ok).toBe(true);
    const dispute = mock.getDispute(0n);
    expect(dispute?.["end-height"] - dispute?.["start-height"]).toBe(1440n);
  });

  it("rejects invalid reason length", () => {
    const longReason = "a".repeat(257);
    const result = mock.initiateDispute(1n, "ST2ESCROW", longReason, null);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_INVALID_REASON);
  });

  it("rejects empty reason", () => {
    const result = mock.initiateDispute(1n, "ST2ESCROW", "", null);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_INVALID_REASON);
  });

  it("rejects voting period too short", () => {
    const result = mock.initiateDispute(1n, "ST2ESCROW", "Issue", 100n);
    expect(result.ok).toBe(false);
  });

  it("rejects voting period too long", () => {
    const result = mock.initiateDispute(1n, "ST2ESCROW", "Issue", 20000n);
    expect(result.ok).toBe(false);
  });

  it("rejects vote before voting starts", () => {
    mock.initiateDispute(1n, "ST2ESCROW", "Test", 720n);
    mock.blockHeight = 99n;
    mock.setCaller("ST1VOTER1");
    const result = mock.castVote(0n, true, 1000n);
    expect(result.ok).toBe(false);
  });

  it("rejects vote after voting ends", () => {
    mock.initiateDispute(1n, "ST2ESCROW", "Test", 720n);
    mock.blockHeight = 821n;
    mock.setCaller("ST1VOTER1");
    const result = mock.castVote(0n, true, 1000n);
    expect(result.ok).toBe(false);
  });

  it("rejects insufficient stake", () => {
    mock.initiateDispute(1n, "ST2ESCROW", "Test", null);
    mock.setCaller("ST1VOTER1");
    const result = mock.castVote(0n, true, 500n);
    expect(result.ok).toBe(false);
  });

  it("rejects duplicate vote", () => {
    mock.initiateDispute(1n, "ST2ESCROW", "Test", null);
    mock.setCaller("ST1VOTER1");
    mock.castVote(0n, true, 1000n);
    const result = mock.castVote(0n, false, 1000n);
    expect(result.ok).toBe(false);
  });

  it("resolves dispute with buyer winning", () => {
    mock.initiateDispute(1n, "ST2ESCROW", "Test", null);
    mock.setCaller("ST1VOTER1");
    mock.castVote(0n, true, 8000n);
    mock.setCaller("ST1VOTER2");
    mock.castVote(0n, true, 12000n);
    mock.setCaller("ST1VOTER3");
    mock.castVote(0n, false, 10000n);
    mock.setCaller("ST1ADMIN");
    mock.advanceBlocks(800n);
    const result = mock.resolveDispute(0n);
    expect(result.ok).toBe(true);
    expect(result.value).toBe("buyer");
  });

  it("resolves to none when quorum not met", () => {
    mock.setQuorum(70n);
    mock.initiateDispute(1n, "ST2ESCROW", "Test", null);
    mock.setCaller("ST1VOTER1");
    mock.castVote(0n, true, 6000n);
    mock.setCaller("ST1VOTER2");
    mock.castVote(0n, false, 5000n);
    mock.setCaller("ST1ADMIN");
    mock.advanceBlocks(800n);
    const result = mock.resolveDispute(0n);
    expect(result.value).toBe("none");
  });

  it("resolves to none on exact tie with quorum", () => {
    mock.initiateDispute(1n, "ST2ESCROW", "Test", null);
    mock.setCaller("ST1VOTER1");
    mock.castVote(0n, true, 10000n);
    mock.setCaller("ST1VOTER2");
    mock.castVote(0n, false, 10000n);
    mock.setCaller("ST1ADMIN");
    mock.advanceBlocks(800n);
    const result = mock.resolveDispute(0n);
    expect(result.value).toBe("none");
  });

  it("rejects resolution before voting ends", () => {
    mock.initiateDispute(1n, "ST2ESCROW", "Test", null);
    mock.advanceBlocks(700n);
    const result = mock.resolveDispute(0n);
    expect(result.ok).toBe(false);
  });

  it("rejects resolution by non-admin non-arbitrator", () => {
    mock.initiateDispute(1n, "ST2ESCROW", "Test", null);
    mock.advanceBlocks(800n);
    mock.setCaller("ST1VOTER1");
    const result = mock.resolveDispute(0n);
    expect(result.ok).toBe(false);
  });

  it("allows arbitrator to resolve", () => {
    mock.registerArbitrator("ST1ARBITRATOR");
    mock.initiateDispute(1n, "ST2ESCROW", "Test", null);
    mock.setCaller("ST1VOTER1");
    mock.castVote(0n, true, 10000n);
    mock.setCaller("ST1ARBITRATOR");
    mock.advanceBlocks(800n);
    const result = mock.resolveDispute(0n);
    expect(result.ok).toBe(true);
  });

  it("tracks total voters correctly", () => {
    mock.initiateDispute(1n, "ST2ESCROW", "Test", null);
    mock.setCaller("ST1VOTER1");
    mock.castVote(0n, true, 1000n);
    mock.setCaller("ST1VOTER2");
    mock.castVote(0n, false, 1000n);
    const dispute = mock.getDispute(0n);
    expect(dispute?.["total-voters"]).toBe(2n);
  });

  it("updates admin successfully", () => {
    mock.setAdmin("ST2NEWADMIN");
    expect(mock.state.admin).toBe("ST2NEWADMIN");
  });

  it("rejects admin change by non-admin", () => {
    mock.setCaller("ST1VOTER1");
    const result = mock.setAdmin("ST2NEWADMIN");
    expect(result.ok).toBe(false);
  });

  it("updates resolution fee", () => {
    mock.setResolutionFee(2000n);
    expect(mock.state.resolutionFee).toBe(2000n);
    mock.initiateDispute(2n, "ST2ESCROW", "Fee test", null);
    expect(mock.state.stxTransfers).toContainEqual({ amount: 2000n, from: "ST1ADMIN", to: "contract" });
  });

  it("updates min stake requirement", () => {
    mock.setMinStake(5000n);
    mock.initiateDispute(1n, "ST2ESCROW", "Test", null);
    mock.setCaller("ST1VOTER1");
    const result = mock.castVote(0n, true, 4000n);
    expect(result.ok).toBe(false);
  });

  it("updates voting period", () => {
    mock.setVotingPeriod(1440n);
    const result = mock.initiateDispute(1n, "ST2ESCROW", "Long vote", null);
    const dispute = mock.getDispute(0n);
    expect(dispute?.["end-height"] - dispute?.["start-height"]).toBe(1440n);
  });

  it("updates quorum threshold", () => {
    mock.setQuorum(75n);
    expect(mock.state.quorumThreshold).toBe(75n);
  });

  it("rejects invalid quorum values", () => {
    const result1 = mock.setQuorum(40n);
    const result2 = mock.setQuorum(95n);
    expect(result1.ok).toBe(false);
    expect(result2.ok).toBe(false);
  });

  it("handles multiple disputes concurrently", () => {
    mock.initiateDispute(1n, "ST2ESCROW", "Dispute 1", null);
    mock.initiateDispute(2n, "ST3ESCROW", "Dispute 2", null);
    expect(mock.getDispute(0n)?.["escrow-id"]).toBe(1n);
    expect(mock.getDispute(1n)?.["escrow-id"]).toBe(2n);
  });

  it("prevents cross-dispute vote interference", () => {
    mock.initiateDispute(1n, "ST2ESCROW", "D1", null);
    mock.initiateDispute(2n, "ST3ESCROW", "D2", null);
    mock.setCaller("ST1VOTER1");
    mock.castVote(0n, true, 1000n);
    const result = mock.castVote(1n, false, 1000n);
    expect(result.ok).toBe(true);
  });

  it("tracks stake balance correctly", () => {
    mock.setRewardTokenBalance("ST1VOTER1", 10000n);
    mock.initiateDispute(1n, "ST2ESCROW", "Test", null);
    mock.setCaller("ST1VOTER1");
    mock.castVote(0n, true, 3000n);
    expect(mock.state.rewardTokenBalance.get("ST1VOTER1")).toBe(7000n);
    expect(mock.state.rewardTokenBalance.get("contract")).toBe(3000n);
  });

  it("rejects vote with insufficient token balance", () => {
    mock.setRewardTokenBalance("ST1VOTER1", 500n);
    mock.initiateDispute(1n, "ST2ESCROW", "Test", null);
    mock.setCaller("ST1VOTER1");
    const result = mock.castVote(0n, true, 1000n);
    expect(result.ok).toBe(false);
  });
});