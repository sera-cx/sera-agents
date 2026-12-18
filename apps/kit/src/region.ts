// Regional editions. The same twelve apps ship as a Malaysia edition (Malay
// names, MYR first) and a Singapore edition (Chinese names, SGD first). An
// edition only changes names, defaults and local notes; the money path is
// the same everywhere.

export type AppId =
  | "payroll"
  | "split-bills"
  | "send-home"
  | "invoices"
  | "request-money"
  | "bulk-pay"
  | "gift-money"
  | "kutu"
  | "savings"
  | "travel"
  | "donate"
  | "fees";

export type ExampleKey =
  | "donateName"
  | "donateFor"
  | "giftFrom"
  | "kutuGroup"
  | "requestFor"
  | "savingsGoal"
  | "sendHomeName"
  | "splitFor";

export type RegionId = "my" | "sg";

export interface AppName {
  name: string;
  /** Romanised name for people who don't read the script, e.g. "Hóngbāo". */
  romanised?: string;
  tagline: string;
}

export interface Region {
  id: RegionId;
  label: string;
  /** Home currency, the default everywhere. */
  currency: string;
  /** Currencies offered in pickers, home first. */
  currencies: string[];
  /** Stablecoins offered to pay from, best first. */
  payWith: string[];
  /** Where people in this region send money home to. */
  sendHome: { currency: string; label: string }[];
  /** Gift occasions, most common first. */
  occasions: { name: string; greeting: string; color: string }[];
  apps: Record<AppId, AppName>;
  /** Local notes shown inside specific apps. */
  notes: Partial<Record<AppId, string>>;
  /** Local placeholder text for form fields. */
  examples: Record<ExampleKey, string>;
}

const OCCASIONS = {
  raya: {
    name: "Hari Raya",
    greeting: "Selamat Hari Raya, maaf zahir dan batin",
    color: "#0f7a3d",
  },
  cny: { name: "Chinese New Year", greeting: "新年快乐，恭喜发财", color: "#b3261e" },
  deepavali: {
    name: "Deepavali",
    greeting: "Happy Deepavali, may light fill your home",
    color: "#a35200",
  },
  christmas: {
    name: "Christmas",
    greeting: "Merry Christmas and a happy new year",
    color: "#1f5130",
  },
  birthday: { name: "Birthday", greeting: "Happy birthday", color: "#4c3a9e" },
  wedding: { name: "Wedding", greeting: "Congratulations on your wedding", color: "#7a4b3a" },
};

export const REGIONS: Record<RegionId, Region> = {
  my: {
    id: "my",
    label: "Malaysia",
    currency: "MYR",
    currencies: ["MYR", "SGD", "USD", "IDR", "PHP", "THB", "INR", "EUR"],
    payWith: ["USDT", "USDC", "MYRT", "XSGD"],
    sendHome: [
      { currency: "IDR", label: "Indonesia" },
      { currency: "PHP", label: "Philippines" },
      { currency: "INR", label: "India" },
      { currency: "VND", label: "Vietnam" },
      { currency: "THB", label: "Thailand" },
      { currency: "MYR", label: "Malaysia" },
      { currency: "SGD", label: "Singapore" },
      { currency: "USD", label: "United States" },
    ],
    occasions: [
      OCCASIONS.raya,
      OCCASIONS.cny,
      OCCASIONS.deepavali,
      OCCASIONS.christmas,
      OCCASIONS.birthday,
      OCCASIONS.wedding,
    ],
    apps: {
      payroll: { name: "Gaji", tagline: "Pay your team in their own currency" },
      "split-bills": { name: "Kongsi", tagline: "Split a bill, settle in any stablecoin" },
      "send-home": { name: "Pulang", tagline: "Send money home, in their currency" },
      invoices: { name: "Invoice", tagline: "Get paid in your currency" },
      "request-money": { name: "Minta", tagline: "Get paid with a link or QR" },
      "bulk-pay": { name: "Bayar Pukal", tagline: "Pay many people in one run" },
      "gift-money": { name: "Duit Raya", tagline: "Gift money, in their currency" },
      kutu: { name: "Kutu", tagline: "Rotating savings with people you trust" },
      savings: { name: "Tabung", tagline: "Save for what matters, in its currency" },
      travel: { name: "Kembara", tagline: "Travel money in every currency" },
      donate: { name: "Derma", tagline: "Accept donations in any stablecoin" },
      fees: { name: "Yuran", tagline: "Pay fees, get a receipt" },
    },
    examples: {
      donateName: "Surau Taman Melati",
      donateFor: "Roof repairs before the monsoon.",
      giftFrom: "Pak Long",
      kutuGroup: "Office kutu 2027",
      requestFor: "Nasi lemak run",
      savingsGoal: "Raya balik kampung",
      sendHomeName: "Mak",
      splitFor: "Dinner at Jalan Alor",
    },
    notes: {
      payroll: "Gaji pays net salary. EPF, SOCSO and PCB still go to the authorities as today.",
    },
  },
  sg: {
    id: "sg",
    label: "Singapore",
    currency: "SGD",
    currencies: ["SGD", "MYR", "USD", "INR", "PHP", "IDR", "CNH", "AUD", "GBP", "EUR"],
    payWith: ["XSGD", "USDC", "USDT", "MYRT"],
    sendHome: [
      { currency: "MYR", label: "Malaysia" },
      { currency: "INR", label: "India" },
      { currency: "PHP", label: "Philippines" },
      { currency: "IDR", label: "Indonesia" },
      { currency: "CNH", label: "China" },
      { currency: "VND", label: "Vietnam" },
      { currency: "THB", label: "Thailand" },
      { currency: "USD", label: "United States" },
    ],
    occasions: [
      OCCASIONS.cny,
      OCCASIONS.wedding,
      OCCASIONS.birthday,
      OCCASIONS.deepavali,
      OCCASIONS.raya,
      OCCASIONS.christmas,
    ],
    apps: {
      payroll: {
        name: "发薪",
        romanised: "Fāxīn",
        tagline: "Payday for your team, each in their own currency",
      },
      "split-bills": {
        name: "分账",
        romanised: "Fēnzhàng",
        tagline: "Split the bill, settle in any stablecoin",
      },
      "send-home": {
        name: "汇家",
        romanised: "Huìjiā",
        tagline: "Send money home, in their currency",
      },
      invoices: {
        name: "发票",
        romanised: "Fāpiào",
        tagline: "Invoices paid in SGD, from any stablecoin",
      },
      "request-money": {
        name: "收款",
        romanised: "Shōukuǎn",
        tagline: "Get paid with a link or QR",
      },
      "bulk-pay": {
        name: "批量付",
        romanised: "Pīliàng fù",
        tagline: "Pay many suppliers in one run",
      },
      "gift-money": {
        name: "红包",
        romanised: "Hóngbāo",
        tagline: "Hongbao for every occasion, in their currency",
      },
      kutu: {
        name: "标会",
        romanised: "Biāohuì",
        tagline: "Rotating savings with people you trust",
      },
      savings: {
        name: "储钱罐",
        romanised: "Chǔqiánguàn",
        tagline: "Save for a goal, in the currency you'll spend",
      },
      travel: {
        name: "旅行钱包",
        romanised: "Lǚxíng qiánbāo",
        tagline: "Travel money in every currency",
      },
      donate: { name: "乐捐", romanised: "Lèjuān", tagline: "Accept donations in any stablecoin" },
      fees: { name: "学费", romanised: "Xuéfèi", tagline: "Pay school fees abroad, get a receipt" },
    },
    examples: {
      donateName: "Bedok community fund",
      donateFor: "Hongbao for seniors this Chinese New Year.",
      giftFrom: "Uncle Tan",
      kutuGroup: "Office 标会 2027",
      requestFor: "Chicken rice run",
      savingsGoal: "CNY trip home",
      sendHomeName: "Mum",
      splitFor: "Dinner at Lau Pa Sat",
    },
    notes: {
      payroll: "发薪 pays net salary. CPF contributions still go to the CPF Board as today.",
      invoices: "For GST-registered businesses, InvoiceNow (Peppol) e-invoicing still applies.",
    },
  },
};

/** Edition for this page: set by the Sera app, the URL (?region=sg), or the deployment. */
export function detectRegion(): RegionId {
  if (typeof window !== "undefined") {
    const host = (window as unknown as { __SERA_HOST__?: { region?: string } }).__SERA_HOST__
      ?.region;
    const q = new URLSearchParams(window.location.search).get("region");
    for (const v of [host, q]) if (v === "sg" || v === "my") return v;
  }
  return defaultRegion();
}

export function defaultRegion(): RegionId {
  const v = typeof process !== "undefined" ? process.env.NEXT_PUBLIC_SERA_REGION : undefined;
  return v === "sg" ? "sg" : "my";
}
