import { task } from "hardhat/config";

/**
 * Deploy the full ConfidentialVault stack and verify every contract on Etherscan.
 *
 * After each deploy, waits 10 seconds for block explorer indexing, then runs
 * `hardhat verify`. Contracts deployed:
 *   1. MockUSDT
 *   2. CUSDTWrapper  (arg: MockUSDT address)
 *   3. ConfidentialVault (args: cUSDT, name, symbol, contractURI)
 *   4. MockYieldStrategy (args: MockUSDT, 10_500)
 *
 * Usage:
 *   npx hardhat deploy-verify --network sepolia
 */
task(
  "deploy-verify",
  "Deploy the full ConfidentialVault stack and verify all contracts",
  async (_taskArgs, hre) => {
    const { ethers, run } = hre;
    const [deployer] = await ethers.getSigners();

    console.log("\n🚀  Deploy & Verify — ConfidentialVault Stack");
    console.log("═══════════════════════════════════════════════════════════");
    console.log("Network: ", hre.network.name);
    console.log("Deployer:", deployer.address);
    console.log("");

    // ── Helper: wait N seconds ──────────────────────────────────────────
    const sleep = (s: number) =>
      new Promise<void>((r) => {
        console.log(`   ⏳ Waiting ${s}s for block explorer indexing...`);
        setTimeout(r, s * 1000);
      });

    // ── Helper: verify with retry ───────────────────────────────────────
    const verify = async (
      address: string,
      constructorArguments: unknown[],
      contractName: string,
    ) => {
      try {
        await run("verify:verify", { address, constructorArguments });
        console.log(`   ✅ ${contractName} verified!\n`);
      } catch (err: any) {
        if (err.message?.toLowerCase().includes("already verified")) {
          console.log(`   ✅ ${contractName} already verified.\n`);
        } else {
          console.log(`   ❌ ${contractName} verification failed: ${err.message}\n`);
        }
      }
    };

    // ════════════════════════════════════════════════════════════════════
    // 1. MockUSDT
    // ════════════════════════════════════════════════════════════════════
    console.log("📦 1/4 — Deploying MockUSDT...");
    const MockUSDT = await ethers.getContractFactory("MockUSDT");
    const usdt = await MockUSDT.deploy();
    await usdt.waitForDeployment();
    console.log(`   Deployed at: ${usdt.target}`);
    await sleep(10);
    await verify(usdt.target.toString(), [], "MockUSDT");

    // ════════════════════════════════════════════════════════════════════
    // 2. CUSDTWrapper
    // ════════════════════════════════════════════════════════════════════
    console.log("📦 2/4 — Deploying CUSDTWrapper...");
    const CUSDTWrapper = await ethers.getContractFactory("CUSDTWrapper");
    const cUsdt = await CUSDTWrapper.deploy(usdt.target);
    await cUsdt.waitForDeployment();
    console.log(`   Deployed at: ${cUsdt.target}`);
    await sleep(10);
    await verify(cUsdt.target.toString(), [usdt.target.toString()], "CUSDTWrapper");

    // ════════════════════════════════════════════════════════════════════
    // 3. ConfidentialVault
    // ════════════════════════════════════════════════════════════════════
    const vaultName = "Agora Vault Share";
    const vaultSymbol = "avUSDT";
    const vaultURI = "";

    console.log("📦 3/4 — Deploying ConfidentialVault...");
    const Vault = await ethers.getContractFactory("ConfidentialVault");
    const vault = await Vault.deploy(cUsdt.target, vaultName, vaultSymbol, vaultURI);
    await vault.waitForDeployment();
    console.log(`   Deployed at: ${vault.target}`);
    await sleep(10);
    await verify(
      vault.target.toString(),
      [cUsdt.target.toString(), vaultName, vaultSymbol, vaultURI],
      "ConfidentialVault",
    );

    // ════════════════════════════════════════════════════════════════════
    // 4. MockYieldStrategy
    // ════════════════════════════════════════════════════════════════════
    const yieldBps = 10_500n; // 1.05× (5% daily)

    console.log("📦 4/4 — Deploying MockYieldStrategy...");
    const Strategy = await ethers.getContractFactory("MockYieldStrategy");
    const strategy = await Strategy.deploy(usdt.target, yieldBps);
    await strategy.waitForDeployment();
    console.log(`   Deployed at: ${strategy.target}`);
    await sleep(10);
    await verify(
      strategy.target.toString(),
      [usdt.target.toString(), yieldBps.toString()],
      "MockYieldStrategy",
    );

    // ════════════════════════════════════════════════════════════════════
    // Summary
    // ════════════════════════════════════════════════════════════════════
    console.log("═══════════════════════════════════════════════════════════");
    console.log("📋  Deployment Summary");
    console.log("═══════════════════════════════════════════════════════════");
    console.log(`  MockUSDT:            ${usdt.target}`);
    console.log(`  CUSDTWrapper:        ${cUsdt.target}`);
    console.log(`  ConfidentialVault:   ${vault.target}`);
    console.log(`  MockYieldStrategy:   ${strategy.target}`);
    console.log("");
    console.log(`  Network:  ${hre.network.name}`);
    console.log(`  Deployer: ${deployer.address}`);
    console.log(`  Keeper:   ${deployer.address} (= deployer)`);
    console.log("\n🎉 All contracts deployed & verification attempted!\n");
  },
);
