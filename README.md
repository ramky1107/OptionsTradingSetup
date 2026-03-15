# 📊 NSE Options Trading Dashboard — OptionsDesk

A comprehensive, real-time **options trading dashboard** for Indian markets (NSE India), featuring live options chain data, Black-Scholes theoretical pricing, Greeks, and probability analytics — all in a clean dark-themed UI.

> ⚠️ **Disclaimer**: This tool is for **educational purposes only**. Not financial advice. Trade at your own risk.

---

## 📸 Screenshots

### Main Dashboard
![Main Dashboard](docs/screenshots/screenshot_main_dashboard.png)
*Full dashboard view showing the top status bar, Black-Scholes Calculator, Column Guide, and the Live Option Chain table with CALL (CE) and PUT (PE) sides.*

---

### Black-Scholes Calculator & Option Chain
![Black-Scholes Calculator](docs/screenshots/screenshot_bs_calculator.png)
*Interactive Black-Scholes calculator with inputs for Spot Price, Strike, Days to Expiry, Risk-Free Rate, and Implied Volatility. Results include theoretical fair price and all Greeks.*

---

### Live Options Chain Table
![Options Chain Table](docs/screenshots/screenshot_options_table.png)
*Detailed options chain table showing columns for LTP, IV%, OI, OI Change, Edge (market vs. BS price), B-S Price, Delta (Δ), Gamma (Γ), Theta (Θ), Vega (N), ATM%, and ITM% — for both CE and PE sides.*

---

## ✨ Features

- 📡 **Live NSE Data** — Fetches 1-minute interval options chain data from NSE India's public API (no API key required)
- 📐 **Black-Scholes Model** — Computes theoretical fair price for each option contract
- 🔢 **Greeks Dashboard** — Delta, Gamma, Theta, Vega, and Rho for every strike
- 🎯 **Probability of ITM** — Probability that an option finishes In-The-Money at expiry
- 🎯 **Probability of ATM** — Probability that an option lands At-The-Money at expiry
- 💹 **Price Edge** — See if the market price is cheap or expensive vs. Black-Scholes theoretical value
- 🔴🟢 **Moneyness Classification** — ATM / ITM / OTM visually highlighted
- 📅 **Expiry Filter** — Filter by any available expiry date
- 🔄 **Auto-Refresh** — Data refreshes automatically every 60 seconds during market hours
- 🕐 **Market Status** — Live indicator showing if NSE is open or closed
- 📊 **Adjustable Strike Range** — Show ±5, ±10, ±15, or ±20 strikes around ATM
- 🖩 **Standalone BS Calculator** — Enter custom parameters to compute price & Greeks on demand

---

## 🗂️ Project Structure

```
OptionsTradingSetup/
│
├── backend/
│   ├── app.py              # Flask backend — NSE API, Black-Scholes engine, REST endpoints
│   └── requirements.txt    # Python dependencies
│
├── frontend/
│   ├── index.html          # Main HTML shell
│   ├── style.css           # Dark-mode styling & layout
│   └── app.js              # Frontend logic — fetch, render, auto-refresh
│
└── docs/
    └── screenshots/        # README screenshots
```

---

## ⚙️ Setup & Installation

### Prerequisites

- Python 3.8+
- pip

### 1. Clone the Repository

```bash
git clone https://github.com/ramky1107/OptionsTradingSetup.git
cd OptionsTradingSetup
```

### 2. Install Python Dependencies

```bash
pip install -r backend/requirements.txt
```

### 3. Start the Backend Server

```bash
python backend/app.py
```

The backend starts on **http://localhost:5000**.

### 4. Open the Frontend

Open `frontend/index.html` directly in your browser, **or** serve it via a simple HTTP server:

```bash
# Using Python's built-in server
python -m http.server 8080 --directory frontend
```

Then navigate to **http://localhost:8080** in your browser.

---

## 🌐 API Endpoints

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/option-chain?symbol=NIFTY` | Full processed options chain with BS Greeks |
| `GET` | `/api/option-chain?symbol=NIFTY&expiry=27-Mar-2025` | Filtered by expiry date |
| `GET` | `/api/symbols` | List of supported indices and stocks |
| `GET` | `/api/market-status` | Whether NSE is currently open |
| `GET` | `/api/bs-calculate?S=22500&K=22500&T=30&r=6.5&sigma=15&type=call` | On-demand Black-Scholes calculation |
| `GET` | `/` | Health check |

---

## 📐 Black-Scholes Model

The dashboard implements the standard **Black-Scholes model** for European options pricing:

```
d1 = [ln(S/K) + (r + σ²/2)·T] / (σ·√T)
d2 = d1 − σ·√T

Call = S·N(d1) − K·e^(−rT)·N(d2)
Put  = K·e^(−rT)·N(−d2) − S·N(−d1)
```

Where:
- **S** = Current spot price
- **K** = Strike price
- **T** = Time to expiry (in years)
- **r** = Risk-free rate (RBI Repo ≈ 6.5%)
- **σ** = Implied volatility
- **N(x)** = Cumulative standard normal distribution

---

## 🔢 Greeks Explained

| Greek | Formula | Meaning |
|-------|---------|---------|
| **Delta (Δ)** | ∂V/∂S | Change in option price per ₹1 change in spot |
| **Gamma (Γ)** | ∂²V/∂S² | Rate of change of Delta |
| **Theta (Θ)** | ∂V/∂t | Daily time decay (usually negative) |
| **Vega (ν)** | ∂V/∂σ | Sensitivity to 1% change in implied volatility |
| **Rho (ρ)** | ∂V/∂r | Sensitivity to 1% change in risk-free rate |

---

## 📡 Data Source

- **NSE India Public API** — No authentication required
- Mimics browser headers to fetch data from:
  - `https://www.nseindia.com/api/option-chain-indices?symbol=NIFTY` (indices)
  - `https://www.nseindia.com/api/option-chain-equities?symbol=RELIANCE` (stocks)
- Data is **cached for 60 seconds** to avoid excessive requests

### Supported Symbols

| Symbol | Name |
|--------|------|
| `NIFTY` | Nifty 50 |
| `BANKNIFTY` | Bank Nifty |
| `FINNIFTY` | Fin Nifty |
| `MIDCPNIFTY` | Mid Cap Nifty |
| Any NSE stock | e.g., `RELIANCE`, `TCS`, `INFY` |

---

## 🛠️ Tech Stack

| Layer | Technology |
|-------|-----------|
| **Backend** | Python, Flask, Flask-CORS |
| **Math Engine** | NumPy, SciPy (stats.norm) |
| **Data Source** | NSE India Public REST API |
| **Frontend** | Vanilla HTML, CSS, JavaScript |
| **Styling** | Custom dark-mode CSS |

---

## 📋 Column Guide

| Column | Meaning |
|--------|---------|
| **LTP** | Last Traded Price of the option |
| **IV%** | Implied Volatility (from market price) |
| **OI** | Open Interest — total outstanding contracts |
| **OI CHG** | Change in Open Interest from previous session |
| **B-S Price** | Black-Scholes theoretical fair price |
| **Edge** | Market LTP minus BS Price (positive = cheap, negative = expensive) |
| **Δ Delta** | Delta Greek |
| **Γ Gamma** | Gamma Greek |
| **Θ Theta** | Daily time decay |
| **N Vega** | Vega Greek |
| **ATM%** | Probability of finishing At-The-Money |
| **ITM%** | Probability of finishing In-The-Money |

---

## 🚀 Usage Tips

1. **Select a Symbol** — Choose from NIFTY, BANKNIFTY, FINNIFTY, or type any NSE stock symbol
2. **Filter by Expiry** — Use the expiry dropdown to focus on a specific weekly/monthly contract
3. **Adjust Strike Range** — Use ±5 to ±20 to see fewer or more strikes around ATM
4. **Use the BS Calculator** — Enter custom parameters to compute fair value without needing live data
5. **Watch the Edge** — A large positive Edge means the option may be underpriced vs. theoretical value
6. **ITM% helps with probability** — Options with higher ITM% are more likely to expire in-the-money

---

## 📄 License

This project is open source and available under the [MIT License](LICENSE).

---

*Built for educational purposes. All options trading involves substantial risk of loss.*
