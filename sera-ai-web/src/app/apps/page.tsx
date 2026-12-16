import Link from "next/link";

const REPO = "https://github.com/sera-cx/sera-agents/tree/main/apps";

const APPS = [
  {
    name: "Gaji",
    tag: "Payroll",
    desc: "Pay your team in their own currency, on payday, from one balance.",
    code: `${REPO}/payroll`,
    ask: "Help me set up Gaji to pay my team",
  },
  {
    name: "Kedai Pay",
    tag: "Accept payments",
    desc: "A checkout page and QR for your shop. Customers pay in any stablecoin, you get yours.",
    code: "https://github.com/sera-cx/sera-pay",
    ask: "Help me set up Kedai Pay for my shop",
  },
  {
    name: "Pulang",
    tag: "Send home",
    desc: "Send money home every month. They get ringgit, rupiah or pesos.",
    code: `${REPO}/send-home`,
    ask: "Help me send money home every month",
  },
  {
    name: "Kongsi",
    tag: "Split bills",
    desc: "Split a bill with friends and collect it in one link.",
    code: `${REPO}/split-bills`,
    ask: "Help me split a bill with friends",
  },
  {
    name: "Invois",
    tag: "Invoices",
    desc: "Send an invoice with a pay link. Know when it's paid.",
    code: `${REPO}/invoices`,
    ask: "Help me send an invoice",
  },
];

export default function AppsPage() {
  const [featured, ...rest] = APPS;
  return (
    <div className="page">
      <div className="page-head">
        <span className="eyebrow">Apps</span>
        <h1 className="display">Apps built on Sera</h1>
        <p className="lede">
          Ready-made apps for paying, getting paid and sending money. Ask Sera to set one up for
          you. They're open source, so builders can fork them.
        </p>
      </div>
      <div className="card-dark stack" style={{ gap: 10 }}>
        <span className="eyebrow" style={{ color: "#9be7b8" }}>
          Featured · {featured.tag}
        </span>
        <div className="display" style={{ fontSize: 34 }}>
          {featured.name}
        </div>
        <p style={{ margin: 0, color: "#d6d6de", maxWidth: 520 }}>{featured.desc}</p>
        <div className="row" style={{ gap: 8, marginTop: 6 }}>
          <Link className="btn btn-primary" href={`/?ask=${encodeURIComponent(featured.ask)}`}>
            Set up with Sera
          </Link>
          <a className="btn" href={featured.code} target="_blank" rel="noreferrer">
            View code
          </a>
        </div>
      </div>
      <div className="grid-cards">
        {rest.map((a) => (
          <div key={a.name} className="card stack" style={{ gap: 8 }}>
            <span className="eyebrow">{a.tag}</span>
            <div style={{ fontWeight: 700, fontSize: 18 }}>{a.name}</div>
            <p className="sub" style={{ margin: 0, fontSize: 14, lineHeight: 1.5 }}>
              {a.desc}
            </p>
            <div className="row" style={{ gap: 8, marginTop: "auto" }}>
              <Link className="btn btn-sm btn-dark" href={`/?ask=${encodeURIComponent(a.ask)}`}>
                Set up
              </Link>
              <a className="btn btn-sm" href={a.code} target="_blank" rel="noreferrer">
                View code
              </a>
            </div>
          </div>
        ))}
      </div>
      <p className="sub">
        Building on Sera? Fork an app or start from the dev kit at agents.sera.cx.
      </p>
    </div>
  );
}
