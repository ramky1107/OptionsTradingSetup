/*
  ================================================================
    NSE Options Dashboard — Frontend JavaScript
  ================================================================
  Responsibilities:
    1. fetchData()       — Poll the Flask backend every 60 seconds
    2. renderTable()     — Build the HTML option chain table
    3. runBSCalculator() — Send user inputs to /api/bs-calculate
    4. updateStats()     — Update the hero stats bar
    5. updateMarketStatus() — Show open/closed badge
    6. Countdown timer   — Visual countdown to next refresh

  Key Design Decisions:
    - Polls on a 60-second interval (user requested 1-minute refresh)
    - Full chain is stored in `window.chainData` so filters
      (expiry, ± strikes range) re-render without re-fetching
    - Expiry dropdown is populated dynamically from NSE response
  ================================================================
*/

"use strict";

// ─── Global State ──────────────────────────────────────────────────────────────
// `chainData` holds the last successful response from the backend.
// We keep it global so the expiry/range filters can re-render without
// making another network request.
window.chainData = null;

// Countdown timer state
let countdownValue  = 60;   // Seconds until next auto-refresh
let countdownHandle = null; // setInterval handle
let refreshHandle   = null; // setTimeout handle for auto-refresh

// ─── Utility Helpers ───────────────────────────────────────────────────────────

/**
 * Format a number as Indian-style currency (₹ with commas).
 * e.g. 22500 → "22,500"   1234567 → "12,34,567"
 */
function formatINR(num) {
  if (num === null || num === undefined || isNaN(num)) return "—";
  return Number(num).toLocaleString("en-IN");
}

/**
 * Format a number to a fixed number of decimal places.
 * Returns "—" for null/undefined/NaN values.
 */
function fmt(num, decimals = 2) {
  if (num === null || num === undefined || isNaN(num)) return "—";
  return Number(num).toFixed(decimals);
}

/**
 * Format Open Interest: show in Lakhs (L) if ≥ 1,00,000, else raw.
 * e.g. 150000 → "1.50L"   500000 → "5.00L"
 */
function fmtOI(num) {
  if (!num || isNaN(num)) return "—";
  if (num >= 100000) return (num / 100000).toFixed(2) + "L";
  if (num >= 1000)   return (num / 1000).toFixed(1) + "K";
  return String(num);
}

/**
 * Apply a CSS class based on whether a number is positive, negative, or zero.
 * Used to colour-code edge, OI change, etc.
 *
 * @param {number|string} val   - The value to test
 * @param {string} posClass     - CSS class if val > 0
 * @param {string} negClass     - CSS class if val < 0
 * @returns {string}            - The HTML class string
 */
function signClass(val, posClass = "green", negClass = "red") {
  const n = parseFloat(val);
  if (isNaN(n) || n === 0) return "";
  return n > 0 ? posClass : negClass;
}


// ─── Countdown Timer ───────────────────────────────────────────────────────────

/**
 * Start the 60-second visual countdown timer shown in the stats bar.
 * Resets and restarts on each data fetch.
 */
function startCountdown() {
  // Clear any existing timers
  if (countdownHandle)  clearInterval(countdownHandle);
  if (refreshHandle)    clearTimeout(refreshHandle);

  countdownValue = 60;
  document.getElementById("countdown-timer").textContent = `${countdownValue}s`;

  // Tick every second
  countdownHandle = setInterval(() => {
    countdownValue -= 1;
    const el = document.getElementById("countdown-timer");
    if (el) el.textContent = `${countdownValue}s`;

    // When reaching 0, trigger refresh
    if (countdownValue <= 0) {
      clearInterval(countdownHandle);
      fetchData(); // Auto-refresh
    }
  }, 1000);
}


// ─── Market Status ─────────────────────────────────────────────────────────────

/**
 * Call /api/market-status and update the badge in the topbar.
 * NSE trading hours: Mon–Fri 09:15 to 15:30 IST.
 */
async function updateMarketStatus() {
  try {
    const res  = await fetch("http://localhost:5000/api/market-status");
    const data = await res.json();

    const badge = document.getElementById("market-status-badge");
    if (data.is_open) {
      badge.textContent = `● Market OPEN — ${data.current_time}`;
      badge.className   = "market-tag open";
    } else {
      badge.textContent = `● Market CLOSED — ${data.current_time}`;
      badge.className   = "market-tag closed";
    }
  } catch (err) {
    const badge = document.getElementById("market-status-badge");
    badge.textContent = "● Backend not running";
    badge.className   = "market-tag closed";
  }
}


// ─── Main Data Fetch ──────────────────────────────────────────────────────────

/**
 * Fetch the option chain from our Flask backend.
 * Called:
 *   (a) on page load
 *   (b) every 60 seconds automatically
 *   (c) when the user clicks "Refresh"
 *   (d) when the symbol or RFR changes
 *
 * Flow:
 *   1. Read user inputs (symbol, expiry, rfr)
 *   2. Show loading indicator
 *   3. GET /api/option-chain
 *   4. On success → store in window.chainData → renderTable()
 *   5. On failure → show error state
 *   6. Start countdown timer for next refresh
 */
async function fetchData() {
  // ── Collect user inputs ────────────────────────────────────────
  const symbol = document.getElementById("symbol-select").value;
  const expiry = document.getElementById("expiry-select").value;
  const rfr    = document.getElementById("rfr-input").value || 6.5;

  // ── Show loading state ─────────────────────────────────────────
  document.getElementById("table-loading").style.display = "flex";
  document.getElementById("table-wrap").style.display   = "none";
  document.getElementById("table-error").style.display  = "none";

  // Spin the refresh icon to indicate loading
  const refreshIcon = document.getElementById("refresh-icon");
  refreshIcon.classList.add("spinning");

  // Update stats bar status
  document.getElementById("data-status").textContent    = "Fetching...";
  document.getElementById("data-status").className      = "stat-value yellow";

  try {
    // ── Build URL with query parameters ───────────────────────────
    let url = `http://localhost:5000/api/option-chain?symbol=${symbol}&rfr=${rfr / 100}`;
    if (expiry) url += `&expiry=${encodeURIComponent(expiry)}`;

    const res  = await fetch(url, { cache: "no-store" }); // Always get fresh data
    const data = await res.json();

    if (data.error) throw new Error(data.error);

    // ── Store and render ──────────────────────────────────────────
    window.chainData = data;

    // Populate the expiry dropdown if it was empty or symbol changed
    populateExpiryDropdown(data.expiry_dates);

    // Update the hero stats bar with spot price and timestamp
    updateStats(data);

    // Build the option chain table
    renderTable();

    // Update status indicator
    document.getElementById("data-status").textContent = "✓ Live";
    document.getElementById("data-status").className   = "stat-value green";

  } catch (err) {
    // ── Show error state ──────────────────────────────────────────
    console.error("Fetch error:", err);
    document.getElementById("table-loading").style.display = "none";
    document.getElementById("table-wrap").style.display   = "none";
    document.getElementById("table-error").style.display  = "flex";
    document.getElementById("error-message").textContent  = `Error: ${err.message}`;

    document.getElementById("data-status").textContent = "✗ Error";
    document.getElementById("data-status").className   = "stat-value red";

  } finally {
    // ── Always: stop spinner, start countdown ─────────────────────
    refreshIcon.classList.remove("spinning");
    startCountdown();       // Reset 60s countdown
    updateMarketStatus();   // Refresh market open/close badge
  }
}


// ─── Populate Expiry Dropdown ─────────────────────────────────────────────────

/**
 * Fill the expiry date <select> with dates from the NSE response.
 * Keeps the previously selected expiry if it's still in the new list.
 *
 * @param {string[]} expiryDates - Array like ["27-Mar-2025", "03-Apr-2025", ...]
 */
function populateExpiryDropdown(expiryDates) {
  const select = document.getElementById("expiry-select");
  const prevValue = select.value;

  // Remove all existing options except the first ("All Expiries")
  while (select.options.length > 1) select.remove(1);

  if (!expiryDates || expiryDates.length === 0) return;

  expiryDates.forEach(date => {
    const opt = document.createElement("option");
    opt.value = date;
    opt.textContent = date;
    select.appendChild(opt);
  });

  // Restore previously selected value if it still exists
  if (prevValue && [...select.options].some(o => o.value === prevValue)) {
    select.value = prevValue;
  } else if (expiryDates.length > 0) {
    // Default to the nearest expiry (weekly)
    select.value = expiryDates[0];
  }
}


// ─── Update Stats Bar ─────────────────────────────────────────────────────────

/**
 * Refresh the 6 hero metric cards at the top of the page.
 *
 * @param {object} data - Processed option chain response from backend
 */
function updateStats(data) {
  // Spot price
  document.getElementById("spot-price").textContent = formatINR(data.spot_price);

  // Find ATM strike (nearest strike to spot price)
  const atmStrike = findATMStrike(data.option_chain, data.spot_price);
  document.getElementById("atm-strike").textContent = atmStrike ? formatINR(atmStrike) : "—";

  // Display RFR
  document.getElementById("rfr-display").textContent =
    `${Number(data.risk_free_rate).toFixed(2)}%`;

  // Last updated timestamp
  document.getElementById("last-updated").textContent = data.timestamp || "—";

  // Update the chain subtitle
  const symbol = document.getElementById("symbol-select").value;
  const expiry = document.getElementById("expiry-select").value || "All";
  document.getElementById("chain-subtitle").textContent =
    `— ${symbol} | Expiry: ${expiry} | ${data.option_chain.length} strikes`;
}

/**
 * Find the strike price closest to the current spot price.
 * This is the ATM (At-The-Money) strike.
 *
 * @param {object[]} chain - Processed option chain array
 * @param {number}   spot  - Current spot price
 * @returns {number|null}  - ATM strike price
 */
function findATMStrike(chain, spot) {
  if (!chain || chain.length === 0) return null;
  let minDiff = Infinity, atmStrike = null;
  chain.forEach(row => {
    const diff = Math.abs(row.strike - spot);
    if (diff < minDiff) { minDiff = diff; atmStrike = row.strike; }
  });
  return atmStrike;
}


// ─── Render Option Chain Table ────────────────────────────────────────────────

/**
 * Build the HTML option chain table from `window.chainData`.
 * Called whenever:
 *   - New data is fetched
 *   - User changes the ± strikes dropdown (no re-fetch needed)
 *
 * Table structure (left to right):
 *   [CE Greeks & probs] [CE market data] | STRIKE | EXPIRY | DAYS |
 *   [PE market data] [PE Greeks & probs]
 */
function renderTable() {
  if (!window.chainData || !window.chainData.option_chain) return;

  const chain    = window.chainData.option_chain;
  const spotPrice = window.chainData.spot_price;

  // ── Find ATM strike index ─────────────────────────────────────
  const atmStrike = findATMStrike(chain, spotPrice);

  // ── Apply ± strikes filter ────────────────────────────────────
  const count = parseInt(document.getElementById("strikes-count").value) || 10;
  let filteredChain = chain;
  if (count < 999) {
    // Find ATM position in the array
    const atmIdx = chain.findIndex(r => r.strike === atmStrike);
    if (atmIdx >= 0) {
      const lo = Math.max(0, atmIdx - count);
      const hi = Math.min(chain.length - 1, atmIdx + count);
      filteredChain = chain.slice(lo, hi + 1);
    }
  }

  // ── Build table rows ──────────────────────────────────────────
  const tbody = document.getElementById("option-tbody");
  tbody.innerHTML = ""; // Clear existing rows

  filteredChain.forEach(row => {
    const isATM = row.strike === atmStrike;
    const tr    = document.createElement("tr");
    if (isATM) tr.classList.add("atm-row");

    const ce = row.CE || {};
    const pe = row.PE || {};

    // Helper: render a cell with optional CSS class
    const td = (val, extraClass = "", title = "") => {
      const t = document.createElement("td");
      t.className   = extraClass;
      t.textContent = val;
      if (title) t.title = title;
      return t;
    };

    // ────────────────────────────────────────────────────────────
    // CALL (CE) columns — displayed on the LEFT side
    // ────────────────────────────────────────────────────────────

    // CE: ITM Probability — the key metric for buyers
    // N(d2) from Black-Scholes: probability of expiring in the money
    tr.appendChild(td(
      ce.prob_itm !== undefined ? `${fmt(ce.prob_itm, 1)}%` : "—",
      `ce-cell ${colorByProb(ce.prob_itm)}`,
      "Probability this CALL expires In-The-Money"
    ));

    // CE: ATM Probability
    tr.appendChild(td(
      ce.prob_atm !== undefined ? `${fmt(ce.prob_atm, 1)}%` : "—",
      "ce-cell dim",
      "Probability this CALL expires At-The-Money (±0.5% band)"
    ));

    // CE: Vega — sensitivity to IV changes
    tr.appendChild(td(
      ce.greeks ? fmt(ce.greeks.vega, 2) : "—",
      "ce-cell",
      "CE Vega: value change per 1% change in implied volatility"
    ));

    // CE: Theta — daily time decay (always negative for buyers)
    tr.appendChild(td(
      ce.greeks ? fmt(ce.greeks.theta, 2) : "—",
      `ce-cell ${ce.greeks ? "red" : ""}`,
      "CE Theta: ₹ lost per day purely due to time passing (time decay)"
    ));

    // CE: Gamma — rate of change of delta
    tr.appendChild(td(
      ce.greeks ? fmt(ce.greeks.gamma, 4) : "—",
      "ce-cell dim",
      "CE Gamma: how quickly delta changes per ₹1 move in underlying"
    ));

    // CE: Delta — proxies for probability ITM in a simpler sense
    tr.appendChild(td(
      ce.greeks ? fmt(ce.greeks.delta, 3) : "—",
      "ce-cell text-blue",
      "CE Delta: option price change per ₹1 change in spot (0 to 1)"
    ));

    // CE: Black-Scholes fair price
    tr.appendChild(td(
      ce.bs_price !== undefined ? fmt(ce.bs_price, 2) : "—",
      "ce-cell dim",
      "CE Black-Scholes theoretical price based on IV and time"
    ));

    // CE: Price Edge (LTP - B-S price)
    const ceEdgeClass = ce.price_edge !== null
      ? (ce.price_edge > 0 ? "edge-positive" : "edge-negative")
      : "";
    tr.appendChild(td(
      ce.price_edge !== null && ce.price_edge !== undefined
        ? (ce.price_edge > 0 ? `+${fmt(ce.price_edge)}` : fmt(ce.price_edge))
        : "—",
      `ce-cell ${ceEdgeClass}`,
      "CE Edge = LTP − B-S Price. Positive means trading CHEAP vs model."
    ));

    // CE: OI Change
    const ceOiChgClass = signClass(ce.oi_change, "oi-up", "oi-down");
    tr.appendChild(td(
      fmtOI(ce.oi_change),
      `ce-cell ${ceOiChgClass}`,
      "CE Change in Open Interest since previous close"
    ));

    // CE: Open Interest
    tr.appendChild(td(fmtOI(ce.oi), "ce-cell", "CE Open Interest"));

    // CE: Implied Volatility %
    tr.appendChild(td(
      ce.iv !== undefined ? `${fmt(ce.iv, 1)}%` : "—",
      "ce-cell dim",
      "CE Implied Volatility — market's expected future volatility"
    ));

    // CE: LTP (Last Traded Price) — with right border separator
    tr.appendChild(td(
      ce.ltp !== undefined ? fmt(ce.ltp, 2) : "—",
      "ce-cell text-blue ce-ltp-cell",
      "CE Last Traded Price (market price)"
    ));

    // ────────────────────────────────────────────────────────────
    // CENTRE: Strike, Expiry, Days to expiry
    // ────────────────────────────────────────────────────────────
    tr.appendChild(td(formatINR(row.strike), "strike-cell"));
    tr.appendChild(td(row.expiry || "—",    "expiry-cell"));
    tr.appendChild(td(row.days_left ?? "—", "days-cell",
      "Calendar days remaining until this option expires"
    ));

    // ────────────────────────────────────────────────────────────
    // PUT (PE) columns — displayed on the RIGHT side
    // ────────────────────────────────────────────────────────────

    // PE: LTP
    tr.appendChild(td(
      pe.ltp !== undefined ? fmt(pe.ltp, 2) : "—",
      "pe-cell text-red pe-ltp-cell",
      "PE Last Traded Price"
    ));

    // PE: IV %
    tr.appendChild(td(
      pe.iv !== undefined ? `${fmt(pe.iv, 1)}%` : "—",
      "pe-cell dim",
      "PE Implied Volatility"
    ));

    // PE: OI
    tr.appendChild(td(fmtOI(pe.oi), "pe-cell", "PE Open Interest"));

    // PE: OI Change
    const peOiChgClass = signClass(pe.oi_change, "oi-up", "oi-down");
    tr.appendChild(td(fmtOI(pe.oi_change), `pe-cell ${peOiChgClass}`,
      "PE Change in Open Interest"
    ));

    // PE: Edge
    const peEdgeClass = pe.price_edge !== null
      ? (pe.price_edge > 0 ? "edge-positive" : "edge-negative")
      : "";
    tr.appendChild(td(
      pe.price_edge !== null && pe.price_edge !== undefined
        ? (pe.price_edge > 0 ? `+${fmt(pe.price_edge)}` : fmt(pe.price_edge))
        : "—",
      `pe-cell ${peEdgeClass}`,
      "PE Edge = LTP − B-S Price"
    ));

    // PE: B-S price
    tr.appendChild(td(
      pe.bs_price !== undefined ? fmt(pe.bs_price, 2) : "—",
      "pe-cell dim",
      "PE Black-Scholes theoretical price"
    ));

    // PE: Delta (negative for puts, -1 to 0)
    tr.appendChild(td(
      pe.greeks ? fmt(pe.greeks.delta, 3) : "—",
      "pe-cell text-red",
      "PE Delta: option price change per ₹1 change in spot (-1 to 0)"
    ));

    // PE: Gamma
    tr.appendChild(td(pe.greeks ? fmt(pe.greeks.gamma, 4) : "—", "pe-cell dim",
      "PE Gamma"
    ));

    // PE: Theta
    tr.appendChild(td(pe.greeks ? fmt(pe.greeks.theta, 2) : "—",
      `pe-cell ${pe.greeks ? "red" : ""}`,
      "PE Theta: daily time decay"
    ));

    // PE: Vega
    tr.appendChild(td(pe.greeks ? fmt(pe.greeks.vega, 2) : "—", "pe-cell",
      "PE Vega"
    ));

    // PE: ATM Probability
    tr.appendChild(td(
      pe.prob_atm !== undefined ? `${fmt(pe.prob_atm, 1)}%` : "—",
      "pe-cell dim",
      "Probability PE expires ATM"
    ));

    // PE: ITM Probability — key metric for put buyers
    tr.appendChild(td(
      pe.prob_itm !== undefined ? `${fmt(pe.prob_itm, 1)}%` : "—",
      `pe-cell ${colorByProb(pe.prob_itm)}`,
      "Probability this PUT expires In-The-Money"
    ));

    tbody.appendChild(tr);
  });

  // ── Show table, hide loader ───────────────────────────────────
  document.getElementById("table-loading").style.display = "none";
  document.getElementById("table-error").style.display  = "none";
  document.getElementById("table-wrap").style.display   = "block";
}

/**
 * Return a CSS colour class based on ITM probability value.
 * High probabilities are green (likely to be ITM),
 * low probabilities are red (unlikely to be ITM).
 *
 * @param {number} prob - Probability percentage (0–100)
 * @returns {string}    - CSS class name
 */
function colorByProb(prob) {
  if (prob === null || prob === undefined) return "dim";
  if (prob >= 60) return "green";
  if (prob >= 40) return "yellow";
  return "red";
}


// ─── Black-Scholes Calculator ──────────────────────────────────────────────────

/**
 * Read the B-S calculator inputs and call /api/bs-calculate.
 * Displays the theoretical price, Greeks, and probability results
 * in the results panel below the inputs.
 */
async function runBSCalculator() {
  const S     = document.getElementById("bs-S").value;
  const K     = document.getElementById("bs-K").value;
  const T     = document.getElementById("bs-T").value;
  const r     = document.getElementById("bs-r").value;
  const sigma = document.getElementById("bs-sigma").value;
  const type  = document.getElementById("bs-type").value;

  const btn = document.getElementById("bs-calc-btn");
  btn.textContent = "Calculating...";
  btn.disabled    = true;

  try {
    const url = `http://localhost:5000/api/bs-calculate`
      + `?S=${S}&K=${K}&T=${T}&r=${r}&sigma=${sigma}&type=${type}`;
    const res  = await fetch(url);
    const data = await res.json();

    if (data.error) throw new Error(data.error);

    // ── Populate result cards ─────────────────────────────────────
    document.getElementById("res-price").textContent =
      `₹${fmt(data.bs_price, 2)}`;

    document.getElementById("res-prob-itm").textContent =
      `${fmt(data.greeks.prob_itm, 2)}%`;

    document.getElementById("res-prob-atm").textContent =
      `${fmt(data.prob_atm, 2)}%`;

    // ── Populate Greeks ───────────────────────────────────────────
    document.getElementById("res-delta").textContent = fmt(data.greeks.delta, 4);
    document.getElementById("res-gamma").textContent = fmt(data.greeks.gamma, 6);
    document.getElementById("res-theta").textContent = fmt(data.greeks.theta, 4);
    document.getElementById("res-vega").textContent  = fmt(data.greeks.vega,  4);
    document.getElementById("res-rho").textContent   = fmt(data.greeks.rho,   4);

    // ── Show the results panel ────────────────────────────────────
    document.getElementById("bs-results").style.display = "block";

  } catch (err) {
    alert(`Calculator error: ${err.message}\nMake sure the Python backend is running.`);
  } finally {
    btn.textContent = "Calculate Fair Price & Greeks";
    btn.disabled    = false;
  }
}


// ─── Panel Toggle ──────────────────────────────────────────────────────────────

/**
 * Collapse or expand a panel body section.
 * Clicking the ▼/▲ button on any panel header triggers this.
 *
 * @param {string} bodyId - The `id` of the panel-body element to toggle
 */
function togglePanel(bodyId) {
  const body   = document.getElementById(bodyId);
  const btn    = body.previousElementSibling.querySelector(".panel-toggle");
  const hidden = body.style.display === "none";
  body.style.display = hidden ? "block" : "none";
  if (btn) btn.textContent = hidden ? "▼" : "▶";
}


// ─── Event Listeners ───────────────────────────────────────────────────────────

/**
 * When the symbol changes, clear the expiry dropdown and re-fetch.
 * We clear expiry because different symbols have different expiry calendars.
 */
document.getElementById("symbol-select").addEventListener("change", () => {
  // Reset expiry dropdown to "All Expiries"
  const sel = document.getElementById("expiry-select");
  while (sel.options.length > 1) sel.remove(1);
  sel.value = "";
  fetchData();
});

/**
 * When expiry changes, re-render the table using cached data.
 * The backend already returned all expiries; filtering is done client-side
 * for instant response, but we also re-fetch to get expiry-filtered data
 * from the backend (the backend supports the `expiry` query param).
 */
document.getElementById("expiry-select").addEventListener("change", fetchData);

/**
 * Risk-free rate: debounce so we don't re-fetch on every keystroke.
 * Wait 800ms after the user stops typing before fetching.
 */
let rfrDebounce = null;
document.getElementById("rfr-input").addEventListener("input", () => {
  clearTimeout(rfrDebounce);
  rfrDebounce = setTimeout(fetchData, 800);
});


// ─── On Page Load ──────────────────────────────────────────────────────────────

/**
 * Initial startup:
 *   1. Show market status
 *   2. Fetch option chain data
 *   3. Start auto-refresh countdown
 */
document.addEventListener("DOMContentLoaded", () => {
  console.log("[OptionsDesk] Dashboard initialising...");

  // Pre-populate B-S calculator with default Nifty values
  // (will update when real spot price loads)
  updateMarketStatus();

  // First data load
  fetchData();

  console.log("[OptionsDesk] Dashboard ready. Auto-refresh every 60 seconds.");
});
