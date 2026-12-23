# Every dollar, traced

A static site that shows a household what it really owns through its funds: the money followed down to the companies, where funds overlap, how the stock money is mixed (by sector, by region, and by size and style, beside a total-world or a total U.S. fund), and what the funds cost. Holdings stay in the browser.

Live: https://devanaire02.github.io/portfolio-look-through/ (cost view: `#costs`)

## Run it

```
npm test        # node --test tests/
npm run serve   # static server on http://127.0.0.1:8137/
```

No build step and no runtime packages: plain ES modules, SVG and CSS.

## Where the data comes from

The fund library at https://devanaire02.github.io/fund-library/ (schema 1). The page reads it with plain GETs, the Mix tab's two comparison funds (VT and VTI) included. When a household is looked through (in the costs-only view, `#costs`, once All tabs is chosen) it also GETs the shared federal rates file, https://devanaire02.github.io/figures/limits.json, and the library's tax records, `tax.json`; neither request carries anything about the household. Anything else that leaves the browser is a bare ticker or CUSIP sent to a lookup service. Names, accounts, dollar amounts, weights and cost basis never leave.
