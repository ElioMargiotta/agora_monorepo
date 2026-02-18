"use client";
import { useState, useEffect, useCallback } from "react";
import {
  useAccount,
  useWriteContract,
  useWaitForTransactionReceipt,
  useReadContract,
} from "wagmi";
import { useQueryClient } from "@tanstack/react-query";
import { parseUnits, formatUnits } from "viem";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Loader2,
  AlertCircle,
  Lock,
  Unlock,
  ArrowDownUp,
  Vault,
  Coins,
  ShieldCheck,
  Eye,
  EyeOff,
  RefreshCw,
  TrendingUp,
  CheckCircle2,
  Info,
} from "lucide-react";
import { SepoliaNetworkGuard } from "@/components/ui/SepoliaNetworkGuard";
import { initializeFheInstance, decryptValue } from "@/lib/fhevm";

import MockUSDTAbi from "@/abis/MockUSDT.json";
import CUSDTWrapperAbi from "@/abis/CUSDTWrapper.json";
import ConfidentialVaultAbi from "@/abis/ConfidentialVault.json";
import MockYieldStrategyAbi from "@/abis/MockYieldStrategy.json";

// ─── Contract addresses ──────────────────────────────────────────────
const USDT_ADDRESS = "0x86dca461b50F7a65b40e1317749c18423363729C";
const CUSDT_ADDRESS = "0xFF9a4Ab664cb0dD2f070aE2dF15fA5766df578Ed";
const VAULT_ADDRESS = "0x042A1E366A7bEa7F65702b4289b03490cBb6eFDE";
const STRATEGY_ADDRESS = "0x55D5CFF39730D7085259708d84FDEe1209A00f90";

const FOREVER = (1n << 48n) - 1n;
const DECIMALS = 6;

// ─── Helpers ─────────────────────────────────────────────────────────
const fmt = (raw, decimals = DECIMALS) => {
  if (raw === null || raw === undefined) return "—";
  return Number(formatUnits(BigInt(raw), decimals)).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
};

const ZERO_HANDLE =
  "0x0000000000000000000000000000000000000000000000000000000000000000";
const isNonZeroHandle = (h) => h && h !== ZERO_HANDLE;

// Ensure a value is a hex string (handles Uint8Array from FHE SDK)
const toHex = (v) => {
  if (typeof v === "string") return v;
  if (v instanceof Uint8Array)
    return (
      "0x" +
      Array.from(v)
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("")
    );
  return String(v);
};

// ─── Encrypted balance display component ─────────────────────────────
function EncryptedBalance({
  label,
  symbol,
  handle,
  contractAddress,
  decryptedValue,
  isDecrypting,
  onDecrypt,
  icon: Icon,
}) {
  const hasHandle = isNonZeroHandle(handle);

  return (
    <div className="flex items-center justify-between p-4 rounded-lg bg-[#E8DCC4]/10 border border-[#E8DCC4]/20">
      <div className="flex items-center gap-3">
        <div className="p-2 rounded-lg bg-[#4D89B0]/10">
          <Icon className="h-5 w-5 text-[#4D89B0]" />
        </div>
        <div>
          <p className="text-sm text-black/60">{label}</p>
          {decryptedValue !== null ? (
            <p className="text-xl font-bold text-black">
              {fmt(decryptedValue)}{" "}
              <span className="text-sm font-normal text-[#4D89B0]/70">
                {symbol}
              </span>
            </p>
          ) : hasHandle ? (
            <div className="flex items-center gap-2">
              <Lock className="h-4 w-4 text-[#4D89B0]" />
              <span className="text-sm font-mono text-black/40">
                {handle.slice(0, 10)}…{handle.slice(-6)}
              </span>
            </div>
          ) : (
            <p className="text-xl font-bold text-black/30">
              0.00{" "}
              <span className="text-sm font-normal text-[#4D89B0]/40">
                {symbol}
              </span>
            </p>
          )}
        </div>
      </div>
      {hasHandle && decryptedValue === null && (
        <Button
          variant="outline"
          size="sm"
          onClick={onDecrypt}
          disabled={isDecrypting}
          className="border-[#4D89B0]/30 text-[#4D89B0] hover:bg-[#4D89B0]/10"
        >
          {isDecrypting ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <>
              <Eye className="h-4 w-4 mr-1" /> Decrypt
            </>
          )}
        </Button>
      )}
      {decryptedValue !== null && (
        <Badge className="bg-green-100 text-green-700 border-green-200">
          <Unlock className="h-3 w-3 mr-1" /> Decrypted
        </Badge>
      )}
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════
// MAIN PAGE
// ═══════════════════════════════════════════════════════════════════════
export default function VaultPage() {
  const { address, isConnected } = useAccount();
  const queryClient = useQueryClient();

  // ── Local state ──────────────────────────────────────────────────
  const [fheInstance, setFheInstance] = useState(null);
  const [fheLoading, setFheLoading] = useState(false);

  const [mintAmount, setMintAmount] = useState("100");
  const [wrapAmount, setWrapAmount] = useState("100");
  const [depositAmount, setDepositAmount] = useState("100");
  const [redeemAmount, setRedeemAmount] = useState("100");

  // Decrypted balances (null = not decrypted yet)
  const [decryptedCusdt, setDecryptedCusdt] = useState(null);
  const [decryptedShares, setDecryptedShares] = useState(null);
  const [isDecryptingCusdt, setIsDecryptingCusdt] = useState(false);
  const [isDecryptingShares, setIsDecryptingShares] = useState(false);

  // Tx tracking
  const [lastAction, setLastAction] = useState("");
  const [txError, setTxError] = useState(null);
  const [txSuccess, setTxSuccess] = useState(false);

  // ── FHE initialization ───────────────────────────────────────────
  useEffect(() => {
    const init = async () => {
      try {
        setFheLoading(true);
        const instance = await initializeFheInstance();
        setFheInstance(instance);
      } catch (err) {
        console.error("FHE init failed:", err);
      } finally {
        setFheLoading(false);
      }
    };
    if (isConnected) init();
  }, [isConnected]);

  // ── Contract reads ───────────────────────────────────────────────

  // USDT balance (public)
  const { data: usdtBalance, refetch: refetchUsdt } = useReadContract({
    address: USDT_ADDRESS,
    abi: MockUSDTAbi.abi,
    functionName: "balanceOf",
    args: [address],
    query: { enabled: !!address, refetchInterval: 8000 },
  });

  // USDT allowance for cUSDT wrapper
  const { data: usdtAllowanceForWrapper, refetch: refetchUsdtAllowance } =
    useReadContract({
      address: USDT_ADDRESS,
      abi: MockUSDTAbi.abi,
      functionName: "allowance",
      args: [address, CUSDT_ADDRESS],
      query: { enabled: !!address, refetchInterval: 8000 },
    });

  // cUSDT encrypted handle
  const { data: cusdtHandle, refetch: refetchCusdtHandle } = useReadContract({
    address: CUSDT_ADDRESS,
    abi: CUSDTWrapperAbi.abi,
    functionName: "confidentialBalanceOf",
    args: [address],
    query: { enabled: !!address, refetchInterval: 8000 },
  });

  // Vault share encrypted handle
  const { data: sharesHandle, refetch: refetchSharesHandle } = useReadContract({
    address: VAULT_ADDRESS,
    abi: ConfidentialVaultAbi.abi,
    functionName: "confidentialShareBalanceOf",
    args: [address],
    query: { enabled: !!address, refetchInterval: 8000 },
  });

  // Vault operator check (is vault operator on user's cUSDT?)
  const { data: isVaultOperator, refetch: refetchOperator } = useReadContract({
    address: CUSDT_ADDRESS,
    abi: CUSDTWrapperAbi.abi,
    functionName: "isOperator",
    args: [address, VAULT_ADDRESS],
    query: { enabled: !!address, refetchInterval: 8000 },
  });

  // Exchange rate (public)
  const { data: exchangeRate } = useReadContract({
    address: VAULT_ADDRESS,
    abi: ConfidentialVaultAbi.abi,
    functionName: "exchangeRate",
    query: { refetchInterval: 10000 },
  });

  // Keeper address (public)
  const { data: keeperAddress } = useReadContract({
    address: VAULT_ADDRESS,
    abi: ConfidentialVaultAbi.abi,
    functionName: "keeper",
    query: { refetchInterval: 30000 },
  });

  // Yield bps (public)
  const { data: yieldBps } = useReadContract({
    address: STRATEGY_ADDRESS,
    abi: MockYieldStrategyAbi.abi,
    functionName: "yieldBps",
    query: { refetchInterval: 30000 },
  });

  // ── Contract writes ──────────────────────────────────────────────
  const {
    writeContract,
    data: txHash,
    isPending,
    error: writeError,
    reset: resetWrite,
  } = useWriteContract();

  const { isLoading: isConfirming, isSuccess: isTxSuccess } =
    useWaitForTransactionReceipt({ hash: txHash });

  // Clear decrypted state + refetch after tx confirms
  useEffect(() => {
    if (isTxSuccess) {
      setTxSuccess(true);
      setDecryptedCusdt(null);
      setDecryptedShares(null);
      refetchUsdt();
      refetchUsdtAllowance();
      refetchCusdtHandle();
      refetchSharesHandle();
      refetchOperator();
      const timer = setTimeout(() => setTxSuccess(false), 4000);
      return () => clearTimeout(timer);
    }
  }, [
    isTxSuccess,
    refetchUsdt,
    refetchUsdtAllowance,
    refetchCusdtHandle,
    refetchSharesHandle,
    refetchOperator,
  ]);

  useEffect(() => {
    if (writeError) {
      setTxError(writeError.message?.slice(0, 200) || "Transaction failed");
      const timer = setTimeout(() => setTxError(null), 6000);
      return () => clearTimeout(timer);
    }
  }, [writeError]);

  // ── Actions ──────────────────────────────────────────────────────

  const handleMint = () => {
    if (!mintAmount) return;
    setLastAction("Minting USDT");
    setTxError(null);
    resetWrite();
    writeContract({
      address: USDT_ADDRESS,
      abi: MockUSDTAbi.abi,
      functionName: "mint",
      args: [address, parseUnits(mintAmount, DECIMALS)],
    });
  };

  const handleApproveWrapper = () => {
    if (!wrapAmount) return;
    setLastAction("Approving cUSDT wrapper");
    setTxError(null);
    resetWrite();
    writeContract({
      address: USDT_ADDRESS,
      abi: MockUSDTAbi.abi,
      functionName: "approve",
      args: [CUSDT_ADDRESS, parseUnits(wrapAmount, DECIMALS)],
    });
  };

  const handleWrap = () => {
    if (!wrapAmount) return;
    setLastAction("Wrapping USDT → cUSDT");
    setTxError(null);
    resetWrite();
    writeContract({
      address: CUSDT_ADDRESS,
      abi: CUSDTWrapperAbi.abi,
      functionName: "wrap",
      args: [address, parseUnits(wrapAmount, DECIMALS)],
    });
  };

  const handleSetOperator = () => {
    setLastAction("Setting vault as operator");
    setTxError(null);
    resetWrite();
    writeContract({
      address: CUSDT_ADDRESS,
      abi: CUSDTWrapperAbi.abi,
      functionName: "setOperator",
      args: [VAULT_ADDRESS, FOREVER],
    });
  };

  const handleDeposit = async () => {
    if (!depositAmount || !fheInstance) return;
    setLastAction("Depositing cUSDT → vault shares");
    setTxError(null);
    resetWrite();
    try {
      const raw = parseUnits(depositAmount, DECIMALS);
      const input = fheInstance.createEncryptedInput(VAULT_ADDRESS, address);
      input.add64(Number(raw));
      const encrypted = await Promise.resolve(input.encrypt());

      const handle = toHex(encrypted.handles[0]);
      const proof = toHex(encrypted.inputProof);

      writeContract({
        address: VAULT_ADDRESS,
        abi: ConfidentialVaultAbi.abi,
        functionName: "confidentialDeposit",
        args: [handle, proof, address],
      });
    } catch (err) {
      setTxError("Encryption failed: " + err.message);
    }
  };

  const handleRedeem = async () => {
    if (!redeemAmount || !fheInstance) return;
    setLastAction("Redeeming vault shares → cUSDT");
    setTxError(null);
    resetWrite();
    try {
      const raw = parseUnits(redeemAmount, DECIMALS);
      const input = fheInstance.createEncryptedInput(VAULT_ADDRESS, address);
      input.add64(Number(raw));
      const encrypted = await Promise.resolve(input.encrypt());

      const handle = toHex(encrypted.handles[0]);
      const proof = toHex(encrypted.inputProof);

      writeContract({
        address: VAULT_ADDRESS,
        abi: ConfidentialVaultAbi.abi,
        functionName: "confidentialRedeem",
        args: [handle, proof, address, address],
      });
    } catch (err) {
      setTxError("Encryption failed: " + err.message);
    }
  };

  // ── FHE Decrypt ─────────────────────────────────────────────────
  const handleDecryptCusdt = useCallback(async () => {
    if (!cusdtHandle || !fheInstance || !address) return;
    setIsDecryptingCusdt(true);
    try {
      // Get the ethers signer from wagmi
      const { BrowserProvider } = await import("ethers");
      const provider = new BrowserProvider(window.ethereum);
      const signer = await provider.getSigner();
      const value = await decryptValue(cusdtHandle, CUSDT_ADDRESS, signer);
      setDecryptedCusdt(value);
    } catch (err) {
      console.error("cUSDT decrypt failed:", err);
      setTxError("Decrypt failed: " + (err.message || "unknown error"));
    } finally {
      setIsDecryptingCusdt(false);
    }
  }, [cusdtHandle, fheInstance, address]);

  const handleDecryptShares = useCallback(async () => {
    if (!sharesHandle || !fheInstance || !address) return;
    setIsDecryptingShares(true);
    try {
      const { BrowserProvider } = await import("ethers");
      const provider = new BrowserProvider(window.ethereum);
      const signer = await provider.getSigner();
      const value = await decryptValue(sharesHandle, VAULT_ADDRESS, signer);
      setDecryptedShares(value);
    } catch (err) {
      console.error("Shares decrypt failed:", err);
      setTxError("Decrypt failed: " + (err.message || "unknown error"));
    } finally {
      setIsDecryptingShares(false);
    }
  }, [sharesHandle, fheInstance, address]);

  // ── Refresh all ──────────────────────────────────────────────────
  const refreshAll = () => {
    setDecryptedCusdt(null);
    setDecryptedShares(null);
    refetchUsdt();
    refetchUsdtAllowance();
    refetchCusdtHandle();
    refetchSharesHandle();
    refetchOperator();
  };

  // ── Loading / not connected ─────────────────────────────────────
  if (!isConnected) {
    return (
      <SepoliaNetworkGuard>
        <div className="min-h-screen bg-gradient-to-br from-white via-[#E8DCC4]/20 to-white">
          <div className="container mx-auto px-4 py-8">
            <Alert>
              <AlertCircle className="h-4 w-4" />
              <AlertDescription>
                Please connect your wallet to access the Confidential Vault.
              </AlertDescription>
            </Alert>
          </div>
        </div>
      </SepoliaNetworkGuard>
    );
  }

  const isBusy = isPending || isConfirming;
  const rateDisplay = exchangeRate
    ? (Number(exchangeRate) / 1_000_000).toFixed(6)
    : "—";
  const yieldPct = yieldBps
    ? ((Number(yieldBps) / 10_000 - 1) * 100).toFixed(1)
    : "—";
  const needsApproval =
    wrapAmount &&
    usdtAllowanceForWrapper !== undefined &&
    parseUnits(wrapAmount || "0", DECIMALS) > (usdtAllowanceForWrapper || 0n);

  return (
    <SepoliaNetworkGuard>
      <div className="min-h-screen bg-gradient-to-br from-white via-[#E8DCC4]/20 to-white">
        <div className="container mx-auto px-4 py-8">
          <div className="max-w-4xl mx-auto space-y-6">
            {/* ── Header ───────────────────────────────────── */}
            <div className="text-center space-y-2">
              <div className="flex items-center justify-center gap-3">
                <div className="p-3 rounded-xl bg-[#4D89B0]/10">
                  <Vault className="h-8 w-8 text-[#4D89B0]" />
                </div>
                <h1 className="text-3xl font-bold text-black">
                  Confidential Vault
                </h1>
              </div>
              <p className="text-black/60 max-w-lg mx-auto">
                Privacy-preserving DeFi vault powered by FHE. Deposit cUSDT,
                earn yield, all balances stay encrypted on-chain.
              </p>
            </div>

            {/* ── Protocol Info Bar ────────────────────────── */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <div className="text-center p-3 rounded-lg bg-white/60 border border-[#E8DCC4]/30">
                <p className="text-xs text-black/50 uppercase tracking-wide">
                  Exchange Rate
                </p>
                <p className="text-lg font-bold text-black">{rateDisplay}</p>
              </div>
              <div className="text-center p-3 rounded-lg bg-white/60 border border-[#E8DCC4]/30">
                <p className="text-xs text-black/50 uppercase tracking-wide">
                  Yield / Cycle
                </p>
                <p className="text-lg font-bold text-green-600">+{yieldPct}%</p>
              </div>
              <div className="text-center p-3 rounded-lg bg-white/60 border border-[#E8DCC4]/30">
                <p className="text-xs text-black/50 uppercase tracking-wide">
                  Vault Operator
                </p>
                <Badge
                  className={
                    isVaultOperator
                      ? "bg-green-100 text-green-700 border-green-200"
                      : "bg-orange-100 text-orange-700 border-orange-200"
                  }
                >
                  {isVaultOperator ? "✓ Approved" : "Not Set"}
                </Badge>
              </div>
              <div className="text-center p-3 rounded-lg bg-white/60 border border-[#E8DCC4]/30">
                <p className="text-xs text-black/50 uppercase tracking-wide">
                  FHE SDK
                </p>
                <Badge
                  className={
                    fheInstance
                      ? "bg-green-100 text-green-700 border-green-200"
                      : "bg-yellow-100 text-yellow-700 border-yellow-200"
                  }
                >
                  {fheLoading ? (
                    <Loader2 className="h-3 w-3 animate-spin mr-1" />
                  ) : null}
                  {fheInstance ? "Ready" : fheLoading ? "Loading…" : "Not Loaded"}
                </Badge>
              </div>
            </div>

            {/* ── Balances ─────────────────────────────────── */}
            <Card className="bg-white/80 border-[#E8DCC4]/30">
              <CardHeader>
                <div className="flex items-center justify-between">
                  <div>
                    <CardTitle className="flex items-center gap-2">
                      <ShieldCheck className="h-5 w-5 text-[#4D89B0]" />
                      Your Balances
                    </CardTitle>
                    <CardDescription>
                      Public USDT is visible. cUSDT & vault shares are
                      encrypted — click Decrypt to reveal.
                    </CardDescription>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={refreshAll}
                    className="border-[#4D89B0]/30 text-[#4D89B0]"
                  >
                    <RefreshCw className="h-4 w-4" />
                  </Button>
                </div>
              </CardHeader>
              <CardContent className="space-y-3">
                {/* USDT — public */}
                <div className="flex items-center justify-between p-4 rounded-lg bg-[#E8DCC4]/10 border border-[#E8DCC4]/20">
                  <div className="flex items-center gap-3">
                    <div className="p-2 rounded-lg bg-green-50">
                      <Coins className="h-5 w-5 text-green-600" />
                    </div>
                    <div>
                      <p className="text-sm text-black/60">USDT Balance</p>
                      <p className="text-xl font-bold text-black">
                        {fmt(usdtBalance)}{" "}
                        <span className="text-sm font-normal text-[#4D89B0]/70">
                          USDT
                        </span>
                      </p>
                    </div>
                  </div>
                  <Badge className="bg-blue-50 text-blue-600 border-blue-200">
                    Public
                  </Badge>
                </div>

                {/* cUSDT — encrypted */}
                <EncryptedBalance
                  label="cUSDT Balance"
                  symbol="cUSDT"
                  handle={cusdtHandle}
                  contractAddress={CUSDT_ADDRESS}
                  decryptedValue={decryptedCusdt}
                  isDecrypting={isDecryptingCusdt}
                  onDecrypt={handleDecryptCusdt}
                  icon={Lock}
                />

                {/* Vault shares — encrypted */}
                <EncryptedBalance
                  label="Vault Shares"
                  symbol="avUSDT"
                  handle={sharesHandle}
                  contractAddress={VAULT_ADDRESS}
                  decryptedValue={decryptedShares}
                  isDecrypting={isDecryptingShares}
                  onDecrypt={handleDecryptShares}
                  icon={Vault}
                />
              </CardContent>
            </Card>

            {/* ── TX Status ────────────────────────────────── */}
            {(isBusy || txSuccess || txError) && (
              <div className="space-y-2">
                {isBusy && (
                  <Alert className="border-[#4D89B0]/30 bg-[#4D89B0]/5">
                    <Loader2 className="h-4 w-4 animate-spin text-[#4D89B0]" />
                    <AlertDescription className="text-[#4D89B0]">
                      {isPending ? "Confirm in wallet…" : "Waiting for confirmation…"}{" "}
                      <span className="text-black/50">({lastAction})</span>
                    </AlertDescription>
                  </Alert>
                )}
                {txSuccess && (
                  <Alert className="border-green-200 bg-green-50">
                    <CheckCircle2 className="h-4 w-4 text-green-600" />
                    <AlertDescription className="text-green-700">
                      {lastAction} — confirmed ✓
                    </AlertDescription>
                  </Alert>
                )}
                {txError && (
                  <Alert variant="destructive">
                    <AlertCircle className="h-4 w-4" />
                    <AlertDescription>{txError}</AlertDescription>
                  </Alert>
                )}
              </div>
            )}

            {/* ── Actions Tabs ─────────────────────────────── */}
            <Tabs defaultValue="deposit" className="space-y-4">
              <TabsList className="grid w-full grid-cols-4 bg-[#E8DCC4]/20">
                <TabsTrigger value="mint">
                  <Coins className="h-4 w-4 mr-1" /> Mint & Wrap
                </TabsTrigger>
                <TabsTrigger value="deposit">
                  <ArrowDownUp className="h-4 w-4 mr-1" /> Deposit
                </TabsTrigger>
                <TabsTrigger value="redeem">
                  <Unlock className="h-4 w-4 mr-1" /> Redeem
                </TabsTrigger>
                <TabsTrigger value="info">
                  <Info className="h-4 w-4 mr-1" /> Info
                </TabsTrigger>
              </TabsList>

              {/* ── MINT & WRAP TAB ──────────────────────── */}
              <TabsContent value="mint">
                <div className="grid md:grid-cols-2 gap-4">
                  {/* Mint USDT */}
                  <Card className="bg-white/80 border-[#E8DCC4]/30">
                    <CardHeader>
                      <CardTitle className="text-lg">1. Mint USDT</CardTitle>
                      <CardDescription>
                        Get test USDT (public ERC-20).
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-3">
                      <div className="flex gap-2">
                        <input
                          type="number"
                          value={mintAmount}
                          onChange={(e) => setMintAmount(e.target.value)}
                          placeholder="Amount"
                          className="flex-1 border border-[#E8DCC4]/30 rounded-md px-3 py-2 bg-white/50 text-sm"
                          min="0"
                          step="1"
                        />
                        <Button
                          onClick={handleMint}
                          disabled={isBusy || !mintAmount}
                          className="bg-[#4D89B0] hover:bg-[#4D89B0]/90 text-white"
                        >
                          {isBusy && lastAction.includes("Mint") ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            "Mint"
                          )}
                        </Button>
                      </div>
                    </CardContent>
                  </Card>

                  {/* Wrap USDT → cUSDT */}
                  <Card className="bg-white/80 border-[#E8DCC4]/30">
                    <CardHeader>
                      <CardTitle className="text-lg">
                        2. Wrap USDT → cUSDT
                      </CardTitle>
                      <CardDescription>
                        Convert public USDT to confidential cUSDT (encrypted).
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-3">
                      <div className="flex gap-2">
                        <input
                          type="number"
                          value={wrapAmount}
                          onChange={(e) => setWrapAmount(e.target.value)}
                          placeholder="Amount"
                          className="flex-1 border border-[#E8DCC4]/30 rounded-md px-3 py-2 bg-white/50 text-sm"
                          min="0"
                          step="1"
                        />
                        {needsApproval ? (
                          <Button
                            onClick={handleApproveWrapper}
                            disabled={isBusy}
                            className="bg-orange-500 hover:bg-orange-600 text-white"
                          >
                            {isBusy && lastAction.includes("Approv") ? (
                              <Loader2 className="h-4 w-4 animate-spin" />
                            ) : (
                              "Approve"
                            )}
                          </Button>
                        ) : (
                          <Button
                            onClick={handleWrap}
                            disabled={isBusy || !wrapAmount}
                            className="bg-[#4D89B0] hover:bg-[#4D89B0]/90 text-white"
                          >
                            {isBusy && lastAction.includes("Wrap") ? (
                              <Loader2 className="h-4 w-4 animate-spin" />
                            ) : (
                              <>
                                <Lock className="h-4 w-4 mr-1" /> Wrap
                              </>
                            )}
                          </Button>
                        )}
                      </div>
                      <p className="text-xs text-black/40">
                        Allowance:{" "}
                        {usdtAllowanceForWrapper !== undefined
                          ? fmt(usdtAllowanceForWrapper)
                          : "—"}{" "}
                        USDT
                      </p>
                    </CardContent>
                  </Card>
                </div>
              </TabsContent>

              {/* ── DEPOSIT TAB ──────────────────────────── */}
              <TabsContent value="deposit">
                <Card className="bg-white/80 border-[#E8DCC4]/30">
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <ArrowDownUp className="h-5 w-5 text-[#4D89B0]" />
                      Deposit cUSDT → Vault
                    </CardTitle>
                    <CardDescription>
                      Deposit confidential cUSDT into the vault. You'll receive
                      encrypted vault shares (avUSDT). The amount is encrypted
                      via FHE before sending.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    {!isVaultOperator && (
                      <Alert className="border-orange-200 bg-orange-50">
                        <AlertCircle className="h-4 w-4 text-orange-600" />
                        <AlertDescription className="text-orange-800">
                          <div className="flex items-center justify-between">
                            <span>
                              Vault needs operator permission on your cUSDT to
                              pull tokens.
                            </span>
                            <Button
                              size="sm"
                              onClick={handleSetOperator}
                              disabled={isBusy}
                              className="ml-3 bg-orange-500 hover:bg-orange-600 text-white"
                            >
                              {isBusy && lastAction.includes("operator") ? (
                                <Loader2 className="h-4 w-4 animate-spin" />
                              ) : (
                                "Approve Vault"
                              )}
                            </Button>
                          </div>
                        </AlertDescription>
                      </Alert>
                    )}
                    <div className="flex gap-2">
                      <input
                        type="number"
                        value={depositAmount}
                        onChange={(e) => setDepositAmount(e.target.value)}
                        placeholder="cUSDT to deposit"
                        className="flex-1 border border-[#E8DCC4]/30 rounded-md px-3 py-2 bg-white/50 text-sm"
                        min="0"
                        step="1"
                      />
                      <Button
                        onClick={handleDeposit}
                        disabled={
                          isBusy ||
                          !depositAmount ||
                          !fheInstance ||
                          !isVaultOperator
                        }
                        className="bg-[#4D89B0] hover:bg-[#4D89B0]/90 text-white"
                      >
                        {isBusy && lastAction.includes("Deposit") ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <>
                            <Lock className="h-4 w-4 mr-1" /> Deposit
                          </>
                        )}
                      </Button>
                    </div>
                    {!fheInstance && (
                      <p className="text-xs text-orange-500">
                        ⚠ FHE SDK not loaded — deposit requires encryption
                      </p>
                    )}
                    <div className="p-3 rounded-lg bg-[#4D89B0]/5 border border-[#4D89B0]/10">
                      <p className="text-xs text-black/50">
                        <Lock className="h-3 w-3 inline mr-1" />
                        Your deposit amount will be encrypted with FHE before
                        being sent on-chain. At current rate ({rateDisplay}),{" "}
                        {depositAmount || "0"} cUSDT ={" "}
                        {exchangeRate
                          ? (
                              (Number(depositAmount || 0) * 1_000_000) /
                              Number(exchangeRate)
                            ).toFixed(2)
                          : "—"}{" "}
                        avUSDT shares.
                      </p>
                    </div>
                  </CardContent>
                </Card>
              </TabsContent>

              {/* ── REDEEM TAB ───────────────────────────── */}
              <TabsContent value="redeem">
                <Card className="bg-white/80 border-[#E8DCC4]/30">
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <Unlock className="h-5 w-5 text-[#4D89B0]" />
                      Redeem Shares → cUSDT
                    </CardTitle>
                    <CardDescription>
                      Burn vault shares to receive cUSDT back. If yield has been
                      applied, you'll get more cUSDT than you deposited.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="flex gap-2">
                      <input
                        type="number"
                        value={redeemAmount}
                        onChange={(e) => setRedeemAmount(e.target.value)}
                        placeholder="Shares to redeem"
                        className="flex-1 border border-[#E8DCC4]/30 rounded-md px-3 py-2 bg-white/50 text-sm"
                        min="0"
                        step="1"
                      />
                      <Button
                        onClick={handleRedeem}
                        disabled={isBusy || !redeemAmount || !fheInstance}
                        className="bg-[#4D89B0] hover:bg-[#4D89B0]/90 text-white"
                      >
                        {isBusy && lastAction.includes("Redeem") ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <>
                            <Unlock className="h-4 w-4 mr-1" /> Redeem
                          </>
                        )}
                      </Button>
                    </div>
                    {!fheInstance && (
                      <p className="text-xs text-orange-500">
                        ⚠ FHE SDK not loaded — redeem requires encryption
                      </p>
                    )}
                    <div className="p-3 rounded-lg bg-green-50 border border-green-100">
                      <p className="text-xs text-black/50">
                        <TrendingUp className="h-3 w-3 inline mr-1 text-green-600" />
                        At current rate ({rateDisplay}), {redeemAmount || "0"}{" "}
                        avUSDT shares ={" "}
                        {exchangeRate
                          ? (
                              (Number(redeemAmount || 0) *
                                Number(exchangeRate)) /
                              1_000_000
                            ).toFixed(2)
                          : "—"}{" "}
                        cUSDT received.
                      </p>
                    </div>
                  </CardContent>
                </Card>
              </TabsContent>

              {/* ── INFO TAB ─────────────────────────────── */}
              <TabsContent value="info">
                <Card className="bg-white/80 border-[#E8DCC4]/30">
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <Info className="h-5 w-5 text-[#4D89B0]" />
                      Contract Addresses & Architecture
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="space-y-2">
                      {[
                        {
                          label: "MockUSDT",
                          addr: USDT_ADDRESS,
                          desc: "Public ERC-20 (6 decimals)",
                        },
                        {
                          label: "CUSDTWrapper",
                          addr: CUSDT_ADDRESS,
                          desc: "Confidential ERC-7984 wrapper",
                        },
                        {
                          label: "ConfidentialVault",
                          addr: VAULT_ADDRESS,
                          desc: "FHE vault (avUSDT shares)",
                        },
                        {
                          label: "MockYieldStrategy",
                          addr: STRATEGY_ADDRESS,
                          desc: `5% yield (${yieldBps || "—"} bps)`,
                        },
                      ].map(({ label, addr, desc }) => (
                        <div
                          key={addr}
                          className="flex items-center justify-between p-3 rounded-lg bg-[#E8DCC4]/10 border border-[#E8DCC4]/20"
                        >
                          <div>
                            <p className="text-sm font-medium text-black">
                              {label}
                            </p>
                            <p className="text-xs text-black/40">{desc}</p>
                          </div>
                          <a
                            href={`https://sepolia.etherscan.io/address/${addr}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-xs font-mono text-[#4D89B0] hover:underline"
                          >
                            {addr.slice(0, 6)}…{addr.slice(-4)}
                          </a>
                        </div>
                      ))}
                    </div>

                    <div className="p-4 rounded-lg bg-[#4D89B0]/5 border border-[#4D89B0]/10 space-y-2">
                      <p className="text-sm font-medium text-black">
                        How it works
                      </p>
                      <div className="text-xs text-black/60 space-y-1 font-mono">
                        <p>1. Mint USDT (public) → Wrap → cUSDT (encrypted)</p>
                        <p>
                          2. Deposit cUSDT → Vault gives you avUSDT shares
                          (encrypted)
                        </p>
                        <p>
                          3. Keeper: unwrap vault's cUSDT → USDT → yield
                          strategy → USDT + 5%
                        </p>
                        <p>4. Keeper: wrap USDT back → vault gets more cUSDT</p>
                        <p>
                          5. Exchange rate updated: 1.000000 → 1.050000
                        </p>
                        <p>
                          6. Redeem shares → you get MORE cUSDT than deposited
                        </p>
                      </div>
                      <div className="mt-3 flex flex-wrap gap-2">
                        <Badge className="bg-green-100 text-green-700 border-green-200">
                          <EyeOff className="h-3 w-3 mr-1" /> Balances
                          encrypted
                        </Badge>
                        <Badge className="bg-green-100 text-green-700 border-green-200">
                          <Lock className="h-3 w-3 mr-1" /> Deposits encrypted
                        </Badge>
                        <Badge className="bg-green-100 text-green-700 border-green-200">
                          <Lock className="h-3 w-3 mr-1" /> Shares encrypted
                        </Badge>
                        <Badge className="bg-blue-50 text-blue-600 border-blue-200">
                          <Eye className="h-3 w-3 mr-1" /> Rate public
                        </Badge>
                      </div>
                    </div>

                    <div className="text-xs text-black/30 text-center">
                      Keeper:{" "}
                      <span className="font-mono">
                        {keeperAddress
                          ? `${keeperAddress.slice(0, 6)}…${keeperAddress.slice(-4)}`
                          : "—"}
                      </span>{" "}
                      · RATE_SCALE: 1,000,000 · Network: Sepolia
                    </div>
                  </CardContent>
                </Card>
              </TabsContent>
            </Tabs>
          </div>
        </div>
      </div>
    </SepoliaNetworkGuard>
  );
}
