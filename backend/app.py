"""
=============================================================
  NSE Options Trading Dashboard - Flask Backend
=============================================================
  Author      : Options Trading Setup
  Description : This backend serves the options chain data
                fetched from NSE India's public API, computes
                Black-Scholes theoretical prices and Greeks,
                and exposes REST API endpoints for the frontend.

  Key Endpoints:
    GET  /api/option-chain?symbol=NIFTY  -> Full options chain
    GET  /api/symbols                    -> Available symbols
    GET  /api/market-status              -> Market open/close
    GET  /api/bs-calculate               -> Black-Scholes calc

  Data Flow:
    NSE Public API -> scrape_nse_options() -> Compute BS Greeks
    -> REST JSON  -> Frontend dashboard
=============================================================
"""

from flask import Flask, jsonify, request
from flask_cors import CORS
import requests
import json
import math
import time
import datetime
import logging
import numpy as np
from scipy import stats

# ─── App Configuration ────────────────────────────────────────────────────────
app = Flask(__name__)
CORS(app)  # Allow cross-origin requests from the frontend

# Configure basic logging so we can see what's happening in the console
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(message)s"
)
logger = logging.getLogger(__name__)

# ─── NSE API Constants ────────────────────────────────────────────────────────
# NSE India's public option chain URL (does not require a login/API key).
# We mimic a real browser request with these headers to avoid being blocked.
NSE_BASE_URL = "https://www.nseindia.com"
NSE_OPTION_CHAIN_URL = "https://www.nseindia.com/api/option-chain-indices?symbol={symbol}"
NSE_STOCK_OPTION_URL = "https://www.nseindia.com/api/option-chain-equities?symbol={symbol}"

# Browser-like headers to prevent NSE from rejecting our requests
HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) "
        "Chrome/120.0.0.0 Safari/537.36"
    ),
    "Accept": "application/json, text/plain, */*",
    "Accept-Language": "en-US,en;q=0.9",
    "Accept-Encoding": "gzip, deflate, br",
    "Referer": "https://www.nseindia.com/option-chain",
}

# ─── In-Memory Cache ───────────────────────────────────────────────────────────
# We cache the last fetched data to avoid hammering NSE's servers.
# Cache expires after 60 seconds (1 minute interval as requested).
_cache = {}
CACHE_TTL_SECONDS = 60  # Cache time-to-live in seconds


# ─── Black-Scholes Model ──────────────────────────────────────────────────────

def black_scholes(S, K, T, r, sigma, option_type="call"):
    """
    Compute the Black-Scholes theoretical price of a European option.

    Parameters:
    -----------
    S     : float  - Current spot price of the underlying (e.g., Nifty index level)
    K     : float  - Strike price of the option contract
    T     : float  - Time to expiry in YEARS (e.g., 30 days = 30/365 = 0.0822)
    r     : float  - Annual risk-free interest rate (decimal form, e.g., 6.5% → 0.065)
    sigma : float  - Implied / Historical volatility (decimal, e.g., 20% → 0.20)
    option_type : str - "call" or "put"

    Returns:
    --------
    price : float  - Theoretical option price (premium)

    Black-Scholes Formula:
    ----------------------
    d1 = [ln(S/K) + (r + σ²/2)·T] / (σ·√T)
    d2 = d1 − σ·√T

    Call = S·N(d1) − K·e^(−rT)·N(d2)
    Put  = K·e^(−rT)·N(−d2) − S·N(−d1)

    where N(x) = cumulative standard normal distribution.
    """
    if T <= 0 or sigma <= 0 or S <= 0 or K <= 0:
        return 0.0

    # d1: measures how far the option is in-the-money, adjusted for time
    d1 = (math.log(S / K) + (r + 0.5 * sigma ** 2) * T) / (sigma * math.sqrt(T))
    # d2: d1 minus one standard deviation move over the remaining time
    d2 = d1 - sigma * math.sqrt(T)

    if option_type.lower() == "call":
        # Call option price
        price = S * stats.norm.cdf(d1) - K * math.exp(-r * T) * stats.norm.cdf(d2)
    else:
        # Put option price
        price = K * math.exp(-r * T) * stats.norm.cdf(-d2) - S * stats.norm.cdf(-d1)

    return round(price, 2)


def compute_greeks(S, K, T, r, sigma, option_type="call"):
    """
    Compute the Black-Scholes Greeks for an option.

    Greeks are sensitivity measures that quantify how an option's
    price changes with respect to various market parameters.

    Parameters: Same as black_scholes()

    Returns:
    --------
    dict with:
      delta  - Rate of change of option price w.r.t. underlying price
               Call delta: 0 to 1  (positive exposure)
               Put  delta: -1 to 0 (negative exposure)

      gamma  - Rate of change of DELTA w.r.t. underlying price
               High gamma = delta changes quickly (risky near expiry ATM)

      theta  - Time decay: how much the option loses per day (usually negative)
               Options lose value as expiry approaches

      vega   - Sensitivity to 1% change in implied volatility
               High vega = option price sensitive to vol changes

      rho    - Sensitivity to 1% change in risk-free interest rate
               Less important for short-dated options

      prob_itm - Probability the option finishes In-The-Money at expiry
               ≈ N(d2) for calls, N(-d2) for puts
               This is the key metric the user requested.
    """
    if T <= 0 or sigma <= 0 or S <= 0 or K <= 0:
        return {
            "delta": 0, "gamma": 0, "theta": 0,
            "vega": 0, "rho": 0, "prob_itm": 0
        }

    d1 = (math.log(S / K) + (r + 0.5 * sigma ** 2) * T) / (sigma * math.sqrt(T))
    d2 = d1 - sigma * math.sqrt(T)

    # Probability density function (PDF) at d1 — used in multiple Greek formulas
    pdf_d1 = stats.norm.pdf(d1)

    # ── Delta ──────────────────────────────────────────────────────────────────
    # Call delta = N(d1); Put delta = N(d1) - 1 = -N(-d1)
    if option_type.lower() == "call":
        delta = stats.norm.cdf(d1)
        prob_itm = stats.norm.cdf(d2)   # Probability call finishes ITM
        rho = K * T * math.exp(-r * T) * stats.norm.cdf(d2) / 100
    else:
        delta = stats.norm.cdf(d1) - 1
        prob_itm = stats.norm.cdf(-d2)  # Probability put finishes ITM
        rho = -K * T * math.exp(-r * T) * stats.norm.cdf(-d2) / 100

    # ── Gamma ──────────────────────────────────────────────────────────────────
    # Same for calls and puts: Γ = PDF(d1) / (S · σ · √T)
    gamma = pdf_d1 / (S * sigma * math.sqrt(T))

    # ── Theta ──────────────────────────────────────────────────────────────────
    # Daily time decay (divided by 365 to convert annual to daily)
    # Negative for long positions — the option "bleeds" value each day
    if option_type.lower() == "call":
        theta = (
            -(S * pdf_d1 * sigma) / (2 * math.sqrt(T))
            - r * K * math.exp(-r * T) * stats.norm.cdf(d2)
        ) / 365
    else:
        theta = (
            -(S * pdf_d1 * sigma) / (2 * math.sqrt(T))
            + r * K * math.exp(-r * T) * stats.norm.cdf(-d2)
        ) / 365

    # ── Vega ───────────────────────────────────────────────────────────────────
    # Sensitivity to 1% change in volatility; same formula for calls and puts
    # Divide by 100 because we express vol as decimal (e.g., 0.20) not percent
    vega = S * pdf_d1 * math.sqrt(T) / 100

    return {
        "delta":   round(delta,   4),
        "gamma":   round(gamma,   6),
        "theta":   round(theta,   4),
        "vega":    round(vega,    4),
        "rho":     round(rho,     4),
        "prob_itm": round(prob_itm * 100, 2)   # Convert to percentage
    }


def get_atm_probability(S, K, T, sigma):
    """
    Compute the probability that the option is ATM (At-The-Money) at expiry.

    An option is considered ATM if the underlying price ends within a small
    band around the strike price. We use the log-normal distribution assumption
    from Black-Scholes to compute this.

    Parameters:
    -----------
    S     : float - Current spot price
    K     : float - Strike price
    T     : float - Time to expiry in years
    sigma : float - Implied volatility (decimal)

    Returns:
    --------
    prob_atm : float - Probability (%) of ending ATM (within ±0.5% of strike)
    """
    if T <= 0 or sigma <= 0:
        return 0.0

    # The underlying follows a log-normal distribution.
    # We compute the probability that S_T ∈ [K * 0.995, K * 1.005]
    # (i.e., within 0.5% of the strike — the ATM band)
    atm_band = 0.005  # 0.5% band

    upper = math.log((K * (1 + atm_band)) / S)
    lower = math.log((K * (1 - atm_band)) / S)

    # Drift term: (r - σ²/2)·T  (using r=0 simplification for probability)
    drift = -0.5 * sigma ** 2 * T
    std   = sigma * math.sqrt(T)

    prob = stats.norm.cdf((upper - drift) / std) - stats.norm.cdf((lower - drift) / std)
    return round(prob * 100, 2)


# ─── NSE Data Fetching ────────────────────────────────────────────────────────

def get_nse_session():
    """
    Create a requests Session with NSE cookies.
    NSE India requires visiting the homepage first to set cookies,
    otherwise the options chain API returns a 401 or empty response.
    """
    session = requests.Session()
    session.headers.update(HEADERS)
    try:
        # Warm-up request to get the NSE session cookies
        session.get(NSE_BASE_URL, timeout=10)
    except Exception as e:
        logger.warning(f"Could not warm up NSE session: {e}")
    return session


def fetch_nse_option_chain(symbol: str, is_index: bool = True) -> dict:
    """
    Fetch the live option chain from NSE India.

    NSE provides a public JSON API at:
      /api/option-chain-indices?symbol=NIFTY    (for indices)
      /api/option-chain-equities?symbol=RELIANCE (for stocks)

    The response contains:
      - filtered.data: list of strike records with CE & PE data
      - filtered.underlyingValue: current spot price
      - records.expiryDates: available expiry dates
      - records.strikePrices: all available strikes

    Parameters:
    -----------
    symbol   : str  - e.g. "NIFTY", "BANKNIFTY", "RELIANCE"
    is_index : bool - True for index options (NIFTY, BANKNIFTY, FINNIFTY)

    Returns:
    --------
    dict with raw NSE API response or error message
    """
    # Check cache first — avoid re-fetching within TTL period
    cache_key = f"option_chain_{symbol}"
    if cache_key in _cache:
        cached_time, cached_data = _cache[cache_key]
        if time.time() - cached_time < CACHE_TTL_SECONDS:
            logger.info(f"Returning cached data for {symbol}")
            return cached_data

    logger.info(f"Fetching fresh NSE option chain for {symbol}")

    try:
        session = get_nse_session()
        url = NSE_OPTION_CHAIN_URL.format(symbol=symbol) if is_index \
              else NSE_STOCK_OPTION_URL.format(symbol=symbol)

        response = session.get(url, timeout=15)
        response.raise_for_status()  # Raise HTTPError for 4xx/5xx

        data = response.json()

        # Cache the successful response
        _cache[cache_key] = (time.time(), data)
        return data

    except requests.exceptions.Timeout:
        logger.error(f"Timeout fetching NSE data for {symbol}")
        return {"error": "Request timed out. NSE API may be slow."}
    except requests.exceptions.ConnectionError:
        logger.error(f"Connection error for {symbol}")
        return {"error": "Could not connect to NSE. Check your internet connection."}
    except requests.exceptions.HTTPError as e:
        logger.error(f"HTTP error {e.response.status_code} for {symbol}")
        return {"error": f"NSE returned HTTP {e.response.status_code}"}
    except json.JSONDecodeError:
        logger.error(f"Could not parse JSON response for {symbol}")
        return {"error": "NSE returned invalid data. Market may be closed."}
    except Exception as e:
        logger.error(f"Unexpected error fetching {symbol}: {e}")
        return {"error": str(e)}


def process_option_chain(raw_data: dict, r: float = 0.065) -> dict:
    """
    Process raw NSE option chain data and enrich it with:
      - Black-Scholes theoretical prices
      - Greeks (delta, gamma, theta, vega)
      - Probability of ITM at expiry
      - Probability of being ATM at expiry
      - Moneyness classification (ATM / ITM / OTM)

    Parameters:
    -----------
    raw_data : dict   - Raw JSON from NSE API
    r        : float  - Risk-free rate (RBI Repo rate ~6.5% = 0.065)

    Returns:
    --------
    dict with processed option chain data ready for the frontend
    """
    if "error" in raw_data:
        return raw_data

    try:
        records  = raw_data.get("records", {})
        filtered = raw_data.get("filtered", {})

        # Current spot price of the underlying (e.g., Nifty 50 at 22,500)
        spot_price = filtered.get("underlyingValue", 0)
        # Available expiry dates (ordered nearest first)
        expiry_dates = records.get("expiryDates", [])

        processed_chain = []

        for item in filtered.get("data", []):
            # ── Parse strike data ────────────────────────────────────
            strike   = item.get("strikePrice", 0)
            expiry   = item.get("expiryDate", "")

            # ── Calculate Time to Expiry (T in years) ────────────────
            # Parse the "DD-Mon-YYYY" format used by NSE
            try:
                exp_date = datetime.datetime.strptime(expiry, "%d-%b-%Y")
                now_date = datetime.datetime.now()
                days_left = max((exp_date - now_date).days, 0)
                T = days_left / 365.0  # Convert to fraction of a year
            except Exception:
                days_left = 0
                T = 0

            # ── Moneyness Classification ─────────────────────────────
            # ATM: strike within 0.5% of spot price
            # ITM: call → strike < spot; put → strike > spot
            pct_diff = abs(strike - spot_price) / spot_price if spot_price else 0
            if pct_diff <= 0.005:
                moneyness = "ATM"
            elif strike < spot_price:
                moneyness = "ITM (CE) / OTM (PE)"
            else:
                moneyness = "OTM (CE) / ITM (PE)"

            # ── Process CALL option (CE) ─────────────────────────────
            ce_data = item.get("CE", {})
            ce_result = {}
            if ce_data:
                # Implied volatility from the market (NSE provides this as %)
                ce_iv = ce_data.get("impliedVolatility", 0) / 100  # Convert % → decimal
                ce_ltp = ce_data.get("lastPrice", 0)  # Last Traded Price

                # Use IV from market if available, else use a default of 20%
                sigma_ce = ce_iv if ce_iv > 0 else 0.20

                # Black-Scholes theoretical price for this call
                bs_ce_price = black_scholes(spot_price, strike, T, r, sigma_ce, "call")
                ce_greeks   = compute_greeks(spot_price, strike, T, r, sigma_ce, "call")
                ce_atm_prob = get_atm_probability(spot_price, strike, T, sigma_ce)

                # Price edge: difference between market price and BS theoretical price
                # Positive = option is trading CHEAP vs theory (potential buy)
                # Negative = option is trading EXPENSIVE vs theory (potential sell)
                price_edge_ce = round(ce_ltp - bs_ce_price, 2) if ce_ltp > 0 else None

                ce_result = {
                    "ltp":          ce_data.get("lastPrice", 0),
                    "bid":          ce_data.get("bidprice", 0),
                    "ask":          ce_data.get("askPrice", 0),
                    "iv":           round(ce_iv * 100, 2),   # Back to % for display
                    "oi":           ce_data.get("openInterest", 0),
                    "oi_change":    ce_data.get("changeinOpenInterest", 0),
                    "volume":       ce_data.get("totalTradedVolume", 0),
                    "bs_price":     bs_ce_price,
                    "price_edge":   price_edge_ce,
                    "greeks":       ce_greeks,
                    "prob_itm":     ce_greeks["prob_itm"],    # Key user metric
                    "prob_atm":     ce_atm_prob,
                }

            # ── Process PUT option (PE) ──────────────────────────────
            pe_data = item.get("PE", {})
            pe_result = {}
            if pe_data:
                pe_iv  = pe_data.get("impliedVolatility", 0) / 100
                pe_ltp = pe_data.get("lastPrice", 0)

                sigma_pe = pe_iv if pe_iv > 0 else 0.20

                bs_pe_price = black_scholes(spot_price, strike, T, r, sigma_pe, "put")
                pe_greeks   = compute_greeks(spot_price, strike, T, r, sigma_pe, "put")
                pe_atm_prob = get_atm_probability(spot_price, strike, T, sigma_pe)

                price_edge_pe = round(pe_ltp - bs_pe_price, 2) if pe_ltp > 0 else None

                pe_result = {
                    "ltp":          pe_data.get("lastPrice", 0),
                    "bid":          pe_data.get("bidprice", 0),
                    "ask":          pe_data.get("askPrice", 0),
                    "iv":           round(pe_iv * 100, 2),
                    "oi":           pe_data.get("openInterest", 0),
                    "oi_change":    pe_data.get("changeinOpenInterest", 0),
                    "volume":       pe_data.get("totalTradedVolume", 0),
                    "bs_price":     bs_pe_price,
                    "price_edge":   price_edge_pe,
                    "greeks":       pe_greeks,
                    "prob_itm":     pe_greeks["prob_itm"],
                    "prob_atm":     pe_atm_prob,
                }

            processed_chain.append({
                "strike":     strike,
                "expiry":     expiry,
                "days_left":  days_left,
                "moneyness":  moneyness,
                "CE":         ce_result,
                "PE":         pe_result,
            })

        return {
            "spot_price":    spot_price,
            "expiry_dates":  expiry_dates,
            "option_chain":  processed_chain,
            "timestamp":     datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
            "risk_free_rate": r * 100,  # Display as %
        }

    except Exception as e:
        logger.error(f"Error processing option chain: {e}")
        return {"error": f"Error processing data: {str(e)}"}


# ─── API Endpoints ────────────────────────────────────────────────────────────

@app.route("/api/option-chain", methods=["GET"])
def get_option_chain():
    """
    GET /api/option-chain?symbol=NIFTY&expiry=27-Mar-2025&rfr=0.065

    Fetch and return the full processed option chain for a symbol.

    Query Parameters:
    -----------------
    symbol  : str   - Index/stock symbol (default: "NIFTY")
    expiry  : str   - Filter by expiry date e.g. "27-Mar-2025" (optional)
    rfr     : float - Risk-free rate as decimal (default: 0.065 = 6.5%)
    """
    symbol    = request.args.get("symbol", "NIFTY").upper()
    expiry    = request.args.get("expiry", None)         # Optional expiry filter
    rfr       = float(request.args.get("rfr", 0.065))   # Risk-free rate

    # Determine if this is an index or equity symbol
    index_symbols = ["NIFTY", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY", "NIFTYNXT50"]
    is_index = symbol in index_symbols

    # Fetch raw NSE data
    raw_data = fetch_nse_option_chain(symbol, is_index)

    # Process and enrich with BS model
    processed = process_option_chain(raw_data, r=rfr)

    if "error" in processed:
        return jsonify(processed), 500

    # Apply expiry filter if specified
    if expiry and "option_chain" in processed:
        processed["option_chain"] = [
            row for row in processed["option_chain"]
            if row["expiry"].strip() == expiry.strip()
        ]

    return jsonify(processed)


@app.route("/api/symbols", methods=["GET"])
def get_symbols():
    """
    GET /api/symbols

    Returns the list of supported symbols for the dashboard.
    Indices are given priority as they're most commonly traded.
    """
    return jsonify({
        "indices": [
            {"symbol": "NIFTY",       "name": "Nifty 50"},
            {"symbol": "BANKNIFTY",   "name": "Bank Nifty"},
            {"symbol": "FINNIFTY",    "name": "Fin Nifty"},
            {"symbol": "MIDCPNIFTY",  "name": "Mid Cap Nifty"},
        ],
        "note": "Stock symbols like RELIANCE, TCS can also be entered manually."
    })


@app.route("/api/bs-calculate", methods=["GET"])
def bs_calculate():
    """
    GET /api/bs-calculate?S=22500&K=22500&T=30&r=6.5&sigma=15&type=call

    On-demand Black-Scholes calculation tool.
    Useful for the user to experiment with different parameters.

    Query Parameters:
    -----------------
    S     : float - Spot price of the underlying
    K     : float - Strike price
    T     : float - Days to expiry
    r     : float - Risk-free rate as PERCENTAGE (e.g., 6.5 for 6.5%)
    sigma : float - Implied volatility as PERCENTAGE (e.g., 15 for 15%)
    type  : str   - "call" or "put"
    """
    try:
        S     = float(request.args.get("S", 22500))
        K     = float(request.args.get("K", 22500))
        T_days = float(request.args.get("T", 30))
        r     = float(request.args.get("r", 6.5)) / 100       # % → decimal
        sigma = float(request.args.get("sigma", 15)) / 100    # % → decimal
        opt_type = request.args.get("type", "call").lower()

        T = T_days / 365.0   # Convert days to years

        price    = black_scholes(S, K, T, r, sigma, opt_type)
        greeks   = compute_greeks(S, K, T, r, sigma, opt_type)
        atm_prob = get_atm_probability(S, K, T, sigma)

        return jsonify({
            "inputs": {
                "spot":      S,
                "strike":    K,
                "days":      T_days,
                "rfr_pct":   r * 100,
                "iv_pct":    sigma * 100,
                "type":      opt_type
            },
            "bs_price":   price,
            "greeks":     greeks,
            "prob_atm":   atm_prob,
        })

    except (ValueError, TypeError) as e:
        return jsonify({"error": f"Invalid parameter: {e}"}), 400


@app.route("/api/market-status", methods=["GET"])
def market_status():
    """
    GET /api/market-status

    Returns whether NSE is currently open for trading.
    NSE trading hours: Mon–Fri, 09:15 to 15:30 IST
    (Excluding Indian public holidays — simplified check here)
    """
    now_ist = datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=5, minutes=30)))
    weekday = now_ist.weekday()  # 0=Monday, 4=Friday, 5=Saturday, 6=Sunday

    is_weekday   = weekday < 5
    market_open  = datetime.time(9, 15)
    market_close = datetime.time(15, 30)
    current_time = now_ist.time()

    is_open = (
        is_weekday and
        market_open <= current_time <= market_close
    )

    return jsonify({
        "is_open":      is_open,
        "current_time": now_ist.strftime("%H:%M:%S IST"),
        "current_date": now_ist.strftime("%d %b %Y"),
        "session":      "Regular" if is_open else "Closed",
        "next_open":    "09:15 IST" if not is_open else "Market is open",
    })


@app.route("/", methods=["GET"])
def health_check():
    """Simple health check endpoint."""
    return jsonify({
        "status": "ok",
        "message": "NSE Options Dashboard Backend is running",
        "version": "1.0.0"
    })


# ─── Entry Point ──────────────────────────────────────────────────────────────
if __name__ == "__main__":
    print("=" * 60)
    print("  NSE Options Trading Dashboard Backend")
    print("  Starting on http://localhost:5000")
    print("  Press Ctrl+C to stop")
    print("=" * 60)
    app.run(debug=True, host="0.0.0.0", port=5000, use_reloader=False)
