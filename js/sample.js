// A made-up household for trying the page out: four accounts, thirteen holdings, $2,300,000.
// Every name and amount here is invented.
import { newHousehold } from './import/accounts.js';

const ACCOUNTS = [
  { id: 'a1', name: 'Joint brokerage', type: 'taxable' },
  { id: 'a2', name: 'Rollover IRA', type: 'traditional' },
  { id: 'a3', name: 'Roth IRA', type: 'roth' },
  { id: 'a4', name: 'HSA', type: 'hsa' },
];

// [account id, ticker, description, value, cost basis (taxable account only)]
const ROWS = [
  ['a1', 'VOO', 'Sample 500 index ETF', 310000, 182000],
  ['a1', 'VTSAX', 'Total market index fund', 240000, 151000],
  ['a1', 'AGTHX', 'Large-cap growth fund', 165000, 118000],
  ['a1', 'QQQ', 'Nasdaq-100 trust', 120000, 46000],
  ['a1', 'VXUS', 'Total international ETF', 140000, 128000],
  ['a1', 'VWIUX', 'Intermediate tax-exempt fund', 205000, 199000],
  ['a2', 'VFIFX', 'Target retirement 2050 fund', 380000],
  ['a2', 'BND', 'Total bond market ETF', 210000],
  ['a2', 'DODGX', 'Stock fund', 230000],
  ['a3', 'CHAT', 'Generative AI and technology ETF', 60000],
  ['a3', 'VGT', 'Information technology ETF', 45000],
  ['a3', 'AVUV', 'US small-cap value ETF', 155000],
  ['a4', 'VTI', 'Total stock market ETF', 40000],
];

export const SAMPLE = newHousehold(
  ACCOUNTS,
  ROWS.map(([acct, sym, desc, value, basis], i) => ({
    id: `h${i + 1}`, acct, sym, cusip: null, desc, value, qty: null, basis: basis ?? null, cash: false, kind: null, bond: null,
  })),
);
SAMPLE.label = 'Sample household';
