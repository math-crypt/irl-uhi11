const status = document.querySelector("#status");
const rpc = "https://rpc.testnet.chain.robinhood.com";
const explorer = "https://explorer.testnet.chain.robinhood.com";
const isAddress = value => typeof value === "string" && /^0x[0-9a-f]{40}$/i.test(value);
async function read(method, params = []) {
  const response = await fetch(rpc, {
    method: "POST", headers: {"Content-Type": "application/json"},
    body: JSON.stringify({jsonrpc: "2.0", id: 1, method, params}),
    signal: AbortSignal.timeout(10000)
  });
  if (!response.ok) throw new Error("The testnet is unavailable.");
  const message = await response.json();
  if (message.error || typeof message.result !== "string") throw new Error("The testnet read failed.");
  return message.result;
}
function formatEther(hex) {
  if (!/^0x[0-9a-f]{1,64}$/i.test(hex)) throw new Error("Unexpected balance response.");
  const digits = BigInt(hex).toString().padStart(19, "0");
  const fraction = digits.slice(-18).replace(/0+$/, "");
  return digits.slice(0, -18) + (fraction ? "." + fraction : "") + " ETH";
}
function showProof(config) {
  const {hook, staking, tickets, openVRF, token, vault, router, demoSwap, demoTicket, launch,
    dailyDrawRequest, dailyDrawPayout, weeklyDrawRequest, weeklyDrawPayout, hourlySetup, hourlyPayout,
    stakingDeposit, stakingTicketClaim, stakingTicket, stakingYieldClaim} = config;
  if (![hook, staking, tickets, openVRF, token, vault, router].every(isAddress) ||
      typeof demoSwap !== "string" || !/^0x[0-9a-f]{64}$/i.test(demoSwap) ||
      typeof launch !== "string" || !/^0x[0-9a-f]{64}$/i.test(launch) ||
      ![dailyDrawRequest, dailyDrawPayout, weeklyDrawRequest, weeklyDrawPayout, hourlySetup, hourlyPayout,
        stakingDeposit, stakingTicketClaim, stakingYieldClaim].every(value =>
        typeof value === "string" && /^0x[0-9a-f]{64}$/i.test(value)) ||
      !Number.isSafeInteger(demoTicket) || demoTicket < 1 ||
      !Number.isSafeInteger(stakingTicket) || stakingTicket < 1) return;
  for (const [id, route] of Object.entries({
    "swap-link": "/tx/" + demoSwap,
    "ticket-link": "/token/" + tickets + "/instance/" + demoTicket,
    "hook-link": "/address/" + hook, "token-link": "/token/" + token,
    "vrf-link": "/address/" + openVRF, "staking-link": "/address/" + staking,
    "vault-link": "/address/" + vault, "launch-link": "/tx/" + launch, "router-link": "/address/" + router,
    "draw-request-link": "/tx/" + dailyDrawRequest, "draw-payment-link": "/tx/" + dailyDrawPayout,
    "weekly-request-link": "/tx/" + weeklyDrawRequest, "weekly-payment-link": "/tx/" + weeklyDrawPayout,
    "hourly-setup-link": "/tx/" + hourlySetup, "hourly-payment-link": "/tx/" + hourlyPayout,
    "staking-deposit-link": "/tx/" + stakingDeposit,
    "staking-ticket-claim-link": "/tx/" + stakingTicketClaim,
    "staking-ticket-link": "/token/" + tickets + "/instance/" + stakingTicket,
    "staking-yield-link": "/tx/" + stakingYieldClaim
  })) document.getElementById(id).href = explorer + route;
  document.querySelector("#proof").hidden = false;
}
async function showVault(config, block) {
  const vaultStatus = document.getElementById("vault-read-status");
  const pool = config.vaultPool;
  if (!pool || !isAddress(pool.stateView) || !/^0x[0-9a-f]{64}$/i.test(pool.id) ||
      typeof pool.irlIsToken0 !== "boolean" || !Array.isArray(pool.tiers) || pool.tiers.length !== 10 ||
      !pool.tiers.every(tier => Array.isArray(tier) && tier.length === 2 && tier.every(Number.isSafeInteger))) {
    throw new Error("Invalid vault configuration.");
  }

  const body = document.querySelector("#vault-tiers tbody");
  const dollars = new Intl.NumberFormat("en-US", {style: "currency", currency: "USD", maximumFractionDigits: 0});
  const cells = pool.tiers.map(([target, unlockTick], i) => {
    const row = body.insertRow();
    for (const value of [i + 1, dollars.format(target), unlockTick]) row.insertCell().textContent = value;
    const cell = row.insertCell();
    cell.className = "vault-status";
    cell.textContent = "—";
    return cell;
  });
  document.getElementById("vault-tiers").hidden = false;

  const call = (to, data) => read("eth_call", [{to, data}, block]);
  const [slot, ...withdrawn] = await Promise.all([
    call(pool.stateView, "0xc815641c" + pool.id.slice(2)), // StateView.getSlot0(bytes32)
    ...cells.map((_, index) => call(config.vault, "0x9ea38b98" + index.toString(16).padStart(64, "0"))) // tierWithdrawn(uint256)
  ]);
  if (!/^0x[0-9a-f]{256}$/i.test(slot) || withdrawn.some(value => !/^0x0{63}[01]$/i.test(value))) {
    throw new Error("Unexpected vault response.");
  }
  const tick = Number(BigInt.asIntN(24, BigInt("0x" + slot.slice(66, 130))));
  cells.forEach((cell, index) => {
    const unlockTick = pool.tiers[index][1];
    const reached = pool.irlIsToken0 ? tick >= unlockTick : tick <= unlockTick;
    const state = BigInt(withdrawn[index]) ? "Withdrawn" : reached ? "Withdrawable" : "Locked";
    cell.textContent = state;
    cell.dataset.state = state;
  });
  vaultStatus.textContent = `Current pool tick: ${tick}. Status at block ${BigInt(block)}.`;
}

async function showPools() {
  const manifest = await fetch("deployment.json", {cache: "no-store"});
  if (!manifest.ok) throw new Error("Deployment information is unavailable.");
  const config = await manifest.json();
  if (config.chainId !== 46630) throw new Error("Invalid testnet configuration.");
  if (config.hook === null) {
    status.textContent = "Waiting for the IRL testnet deployment.";
    return;
  }
  const {hook, staking} = config;
  if (!isAddress(hook) || !isAddress(staking)) throw new Error("Invalid testnet contract addresses.");
  showProof(config);
  if (BigInt(await read("eth_chainId")) !== 46630n) throw new Error("Unexpected testnet network.");
  const block = await read("eth_blockNumber");
  const vaultRead = showVault(config, block).catch(() => {
    document.getElementById("vault-read-status").textContent = "Live tier status is unavailable.";
  });
  const selectors = {
    daily: "0x770b1036", weekly: "0xca0bf0cc", hourly: "0xba27ad89",
    protocol: "0x545475d4", buyback: "0x39a704dc"
  };
  const values = await Promise.all([
    ...Object.entries(selectors).map(async ([id, data]) =>
      [id, formatEther(await read("eth_call", [{to: hook, data}, block]))]),
    read("eth_getBalance", [staking, block]).then(value => ["staking", formatEther(value)])
  ]);
  for (const [id, value] of values) document.getElementById(id).textContent = value;
  status.textContent = "Live balances at Robinhood Chain Testnet block " + BigInt(block) + ".";
  await vaultRead;
}
showPools().catch(error => { status.textContent = "Live balances unavailable. " + error.message; });
