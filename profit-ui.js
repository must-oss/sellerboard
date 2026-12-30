// 손익 분석 · 판매 추이 · 도매가 관리
// 숫자는 PC 프로그램(sales.py)이 모은 날짜·옵션별 합계(pl_daily)로 계산한다. 여기서는 쿠팡에 아무것도 보내지 않는다.
const PL = {
  norm: s => (s || "").replace(/\s+/g, " ").trim(),
  ymd: d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`,
  add(day, n) { const d = new Date(day + "T12:00:00"); d.setDate(d.getDate() + n); return PL.ymd(d); },
  days(a, b) { const r = []; for (let d = a; d <= b && r.length < 800; d = PL.add(d, 1)) r.push(d); return r; },
  itemKey: p => p.supplier + "|" + (p.code && p.code !== "-" ? p.code : PL.norm(p.order_name || p.coupang_name)),
  // 옵션 이름 "2개 30회분" → 도매 상품 2개
  parseUnits(name) { const m = (name || "").match(/(\d+)\s*개/); return m ? Math.max(1, Number(m[1])) : 1; },
  content: name => ((name || "").replace(/\d+\s*개/, "").match(/\d+(?:\.\d+)?\s*(?:정|회분|포|g|L|ml|캡슐)/i) || [""])[0].replace(/\s/g, ""),
  // 한 줄(날짜·옵션)의 손익. 금액은 모두 부가세 포함이라 남은 돈의 1/11 이 낼 부가세다.
  line(r, cost, units, feeRate) {
    const net = r.gross - r.coupon, fee = net * feeRate / 100 * 1.1;
    const out = { qty: r.qty, orders: r.orders, gross: r.gross, coupon: r.coupon, net, fee, goods: 0, ship: 0, vat: 0, profit: 0, known: false, netKnown: 0 };
    if (!cost || (r.channel === "rg" && cost.rg_fee == null)) return out;
    out.goods = cost.unit_cost * units * r.qty;
    out.ship = r.channel === "rg" ? cost.rg_fee * r.qty : cost.ship_fee * r.orders;
    const left = net - fee - out.goods - out.ship;
    out.vat = left / 11; out.profit = left - out.vat; out.known = true; out.netKnown = net;
    return out;
  },
  sum(list) {
    const t = { qty: 0, orders: 0, gross: 0, coupon: 0, net: 0, fee: 0, goods: 0, ship: 0, vat: 0, profit: 0, netKnown: 0, unknown: 0 };
    list.forEach(x => { ["qty", "orders", "gross", "coupon", "net", "fee", "goods", "ship", "vat", "profit", "netKnown"].forEach(k => t[k] += x[k]); if (!x.known) t.unknown += x.net; });
    t.margin = t.netKnown > 0 ? t.profit / t.netKnown : null; return t;
  },
  // 기간의 앞 절반과 뒤 절반의 하루 평균을 비교. 판매가 적어 우연일 수 있으면 단정하지 않는다.
  trend(series) {
    const h = Math.floor(series.length / 2), s = a => a.reduce((x, y) => x + y, 0), a = s(series.slice(0, h)), b = s(series.slice(-h)), tot = s(series);
    const change = a > 0 ? b / a - 1 : null, z = a + b > 0 ? (b - a) / Math.sqrt(a + b) : 0;
    let k = "flat"; if (tot < 10 || h < 3) k = "few"; else if (change != null && change <= -0.2) k = z <= -2 ? "down" : "maybe"; else if (change == null || change >= 0.2) k = z >= 2 ? "up" : "flat";
    return { a: a / Math.max(1, h), b: b / Math.max(1, h), change, k, tot };
  },
};
const plWon = n => (n < 0 ? "-" : "") + Math.abs(Math.round(n)).toLocaleString("ko-KR") + "원";
const plPct = (n, sign) => n == null ? "-" : (sign && n > 0 ? "+" : "") + (n * 100).toFixed(1) + "%";
const plDay = d => { const [, m, x] = d.split("-"); return `${+m}/${+x}`; };
const plWeek = d => "일월화수목금토"[new Date(d + "T12:00:00").getDay()];
const plErr = e => /pl_\w+/.test(e.message || "") && /find the table|does not exist/.test(e.message || "") ? "손익 저장 표가 아직 없습니다. 안내받은 SQL을 Supabase에서 한 번 실행한 뒤 새로고침하세요." : e.message;

async function plAll(table, storeId, tune) {
  const out = [];
  for (let i = 0; ; i += 1000) {
    let q = sb.from(table).select("*").eq("store_id", storeId); q = tune ? tune(q) : q;
    const { data, error } = await q.range(i, i + 999); if (error) throw error;
    out.push(...data); if (data.length < 1000) return out;
  }
}
// 공통 자료: 옵션·도매가·설정 + 필요한 날짜의 판매
function usePl(store, products, from, to) {
  const [base, setBase] = useState(null), [rows, setRows] = useState(null), [err, setErr] = useState(""), [n, setN] = useState(0);
  useEffect(() => { let on = true; setErr("");
    Promise.all([plAll("pl_options", store.id, q => q.order("vendor_item_id")), plAll("pl_costs", store.id, q => q.order("id")), plAll("pl_settings", store.id, q => q.order("store_id"))])
      .then(([o, c, s]) => on && setBase({ options: o, costs: c, setting: s[0] || { fee_rate: 10.6 } })).catch(e => on && setErr(plErr(e))); return () => { on = false; }; }, [store.id, n]);
  useEffect(() => { let on = true; if (!from || !to || from > to) return; setRows(null);
    plAll("pl_daily", store.id, q => q.gte("day", from).lte("day", to).order("day").order("vendor_item_id").order("channel")).then(r => on && setRows(r)).catch(e => on && setErr(plErr(e))); return () => { on = false; }; }, [store.id, from, to, n]);
  const model = useMemo(() => {
    if (!base) return null;
    const byName = {}; products.forEach(p => byName[PL.norm(p.coupang_name)] = p);
    const costs = {}; base.costs.forEach(c => (costs[c.item_key] = costs[c.item_key] || []).push(c)); Object.values(costs).forEach(l => l.sort((a, b) => a.valid_from < b.valid_from ? -1 : 1));
    const opt = {}; base.options.forEach(o => { const p = byName[PL.norm(o.product_name)]; opt[o.vendor_item_id] = { ...o, prod: p, key: p ? PL.itemKey(p) : null, n: o.units || PL.parseUnits(o.item_name) }; });
    const costOf = (key, day) => { const l = costs[key]; if (!l) return null; let hit = l[0]; l.forEach(c => { if (c.valid_from <= day) hit = c; }); return hit; };
    const calc = r => { const o = opt[r.vendor_item_id] || { n: 1, key: null, product_name: "이름 없는 상품" }; return { ...PL.line(r, o.key && costOf(o.key, r.day), o.n, Number(base.setting.fee_rate)), day: r.day, vid: r.vendor_item_id, channel: r.channel, o }; };
    return { ...base, opt, costs, costOf, calc };
  }, [base, products]);
  return { model, rows, err, reload: () => setN(x => x + 1) };
}

// ───────── 기간 고르기 ─────────
const PL_PRESET = { "1": "어제", "7": "최근 7일", "14": "최근 14일", "30": "최근 30일", "60": "최근 60일", month: "이번 달", prev: "지난 달" };
function plRange(k) {
  const t = PL.ymd(new Date()), first = t.slice(0, 8) + "01";
  if (k === "month") return [first, t];
  if (k === "prev") { const e = PL.add(first, -1); return [e.slice(0, 8) + "01", e]; }
  return [PL.add(t, -Number(k)), PL.add(t, -1)];   // 오늘은 아직 덜 팔렸으므로 뺀다
}
function Period({ keys, preset, range, onChange }) {
  return html`<div className="row"><div className="filters" style=${{ margin: 0 }}>${keys.map(k => html`<button key=${k} className=${"chip" + (preset === k ? " on" : "")} onClick=${() => onChange(k, plRange(k))}>${PL_PRESET[k]}</button>`)}</div>
    <input className="in" style=${{ padding: "4px 8px" }} type="date" aria-label="시작일" value=${range[0]} max=${range[1]} onChange=${e => e.target.value && onChange("", [e.target.value, range[1]])} /> ~
    <input className="in" style=${{ padding: "4px 8px" }} type="date" aria-label="종료일" value=${range[1]} min=${range[0]} max=${PL.ymd(new Date())} onChange=${e => e.target.value && onChange("", [range[0], e.target.value])} /></div>`;
}
const PlSync = ({ m }) => m && m.setting.synced_at ? html`<span className="muted">판매 자료 ${fmt(m.setting.synced_at)} 기준 · 취소·반품 제외</span>` : html`<span className="muted">판매 자료를 아직 모으지 않았습니다</span>`;

// ───────── 일별 막대 그래프 (한 가지 숫자만) ─────────
function DayBars({ days, values, format, height = 190, label }) {
  const [hover, setHover] = useState(null), box = React.useRef(null), [w, setW] = useState(800);
  useEffect(() => { if (!box.current) return; const f = () => box.current && setW(Math.max(280, box.current.clientWidth)); f(); const o = new ResizeObserver(f); o.observe(box.current); return () => o.disconnect(); }, []);
  const L = 62, B = 24, T = 14, max = Math.max(0, ...values), min = Math.min(0, ...values);
  const nice = v => { if (v <= 0) return 0; const p = 10 ** Math.floor(Math.log10(v)); return [1, 2, 2.5, 5, 10].map(x => x * p).find(x => x >= v); };
  const step = nice((max - min) / 3) || 1, top = Math.max(step, Math.ceil(max / step) * step), bot = Math.floor(min / step) * step;
  const y = v => T + (height - T - B) * (top - v) / (top - bot), bw = (w - L) / days.length, gap = bw > 8 ? 2 : bw > 3 ? 1 : 0, barW = Math.max(1, Math.min(24, bw - gap));
  const ticks = []; for (let v = bot; v <= top + step / 2; v += step) ticks.push(v);
  const every = Math.ceil(days.length / Math.max(1, Math.floor((w - L) / 46)));
  const bar = (i, v) => { const x = L + i * bw + (bw - barW) / 2, y0 = y(0), y1 = y(v), r = Math.min(4, barW / 2, Math.abs(y1 - y0)), s = v >= 0 ? 1 : -1; return `M${x},${y0}V${y1 + s * r}Q${x},${y1} ${x + r},${y1}H${x + barW - r}Q${x + barW},${y1} ${x + barW},${y1 + s * r}V${y0}Z`; };
  return html`<div ref=${box} style=${{ position: "relative" }} onMouseLeave=${() => setHover(null)}>
    <svg width=${w} height=${height} role="img" aria-label=${label} style=${{ display: "block" }}>
      ${ticks.map(v => html`<g key=${v}><line x1=${L} x2=${w} y1=${y(v)} y2=${y(v)} stroke=${v === 0 ? "#c9cdd6" : "#eef0f4"} /><text x=${L - 8} y=${y(v) + 4} textAnchor="end" fontSize="11" fill="#6b7280">${Math.abs(v) >= 10000 ? (v / 10000).toLocaleString() + "만" : v.toLocaleString()}</text></g>`)}
      ${days.map((d, i) => html`<g key=${d}>${hover === i && html`<rect x=${L + i * bw} y=${T} width=${bw} height=${height - T - B} fill="#edf1fe" />`}
        ${values[i] ? html`<path d=${bar(i, values[i])} fill=${values[i] < 0 ? "#d92d20" : "#3056e8"} />` : ""}
        ${i % every === 0 && html`<text x=${L + i * bw + bw / 2} y=${height - 7} textAnchor="middle" fontSize="11" fill="#6b7280">${plDay(d)}</text>`}
        <rect x=${L + i * bw} y="0" width=${bw} height=${height} fill="transparent" onMouseEnter=${() => setHover(i)} onClick=${() => setHover(i)} /></g>`)}
    </svg>
    ${hover != null && days[hover] && html`<div style=${{ position: "absolute", top: 0, left: Math.min(w - 150, Math.max(L, L + hover * bw + bw + 6)), background: "#14161a", color: "#fff", borderRadius: 8, padding: "6px 10px", fontSize: 12.5, pointerEvents: "none", whiteSpace: "nowrap" }}>${plDay(days[hover])} (${plWeek(days[hover])})<br /><b>${format(values[hover])}</b></div>`}
  </div>`;
}
function Spark({ values }) {
  const w = 132, h = 30, m = Math.max(1, ...values), bw = w / values.length;
  return html`<svg width=${w} height=${h} aria-hidden="true">${values.map((v, i) => html`<rect key=${i} x=${i * bw + 0.5} width=${Math.max(1, bw - (bw > 4 ? 2 : 0.5))} y=${h - Math.max(1, v / m * (h - 2))} height=${Math.max(1, v / m * (h - 2))} rx=${bw > 6 ? 1.5 : 0} fill=${v ? "#3056e8" : "#d6d9e0"} />`)}</svg>`;
}

const PlName = ({ name, sub }) => html`<div className="pname" style=${{ maxWidth: 420 }}>${name}</div>${sub && html`<div className="muted" style=${{ fontSize: 12.5 }}>${sub}</div>`}`;
const plTitle = o => o.prod ? (o.prod.order_name || o.product_name) : o.product_name;
// 묶어 보기: 같은 도매 상품 / 쿠팡 상품 / 옵션
const PL_GROUP = {
  item: { l: "도매 상품별", key: o => o.key || "?" + PL.norm(o.product_name), name: plTitle, sub: o => o.prod ? supLabel(o.prod.supplier) + (o.prod.code && o.prod.code !== "-" ? " " + o.prod.code : "") : "도매처 연결 안 됨" },
  prod: { l: "쿠팡 상품별", key: o => PL.norm(o.product_name), name: o => o.product_name, sub: o => o.prod ? supLabel(o.prod.supplier) + " · " + (o.prod.order_name || "") : "도매처 연결 안 됨" },
  opt: { l: "옵션별", key: o => String(o.vendor_item_id), name: o => o.product_name, sub: o => o.item_name || "" },
};

// ───────── 손익 분석 ─────────
function ProfitPage({ store, products, go }) {
  const [preset, setPreset] = useState("30"), [range, setRange] = useState(plRange("30")), [group, setGroup] = useState("item"), [chart, setChart] = useState("profit");
  const [sort, setSort] = useState("profit"), [asc, setAsc] = useState(false), [open, setOpen] = useState(null), [q, setQ] = useState("");
  const len = PL.days(range[0], range[1]).length, prevFrom = PL.add(range[0], -len);
  const { model: m, rows, err } = usePl(store, products, prevFrom, range[1]);
  const v = useMemo(() => {
    if (!m || !rows) return null;
    const all = rows.map(m.calc), cur = all.filter(x => x.day >= range[0]), old = all.filter(x => x.day < range[0]);
    const byDay = {}; cur.forEach(x => (byDay[x.day] = byDay[x.day] || []).push(x));
    const days = PL.days(range[0], range[1]), G = {}; let list;
    if (group === "month" || group === "day") { cur.forEach(x => { const k = group === "day" ? x.day : x.day.slice(0, 7); (G[k] = G[k] || { key: k, name: group === "day" ? `${plDay(k)} (${plWeek(k)})` : k.replace("-", "년 ") + "월", l: [] }).l.push(x); }); }
    else { const g = PL_GROUP[group]; cur.forEach(x => { const k = g.key(x.o); (G[k] = G[k] || { key: k, name: g.name(x.o), sub: g.sub(x.o), l: [] }).l.push(x); }); }
    list = Object.values(G).map(x => ({ ...x, ...PL.sum(x.l) }));
    return { cur: PL.sum(cur), old: PL.sum(old), hasOld: old.length > 0, days, daily: days.map(d => PL.sum(byDay[d] || [])), list, rg: PL.sum(cur.filter(x => x.channel === "rg" && !x.known)), miss: PL.sum(cur.filter(x => x.channel !== "rg" && !x.known)) };
  }, [m, rows, range, group]);
  const cols = [["qty", "판매"], ["net", "매출(쿠폰 뺀)"], ["goods", "도매가"], ["ship", "배송비"], ["fee", "쿠팡 수수료"], ["vat", "부가세"], ["profit", "순이익"], ["margin", "마진율"]];
  const time = group === "day" || group === "month";
  const list = v ? v.list.filter(x => !q || (x.name + (x.sub || "")).toLowerCase().includes(q.toLowerCase())).sort((a, b) => { const A = sort === "name" ? a.key : a[sort] ?? -1e15, B = sort === "name" ? b.key : b[sort] ?? -1e15; return (A < B ? -1 : A > B ? 1 : 0) * (asc ? 1 : -1); }) : [];
  const head = (k, l) => html`<th key=${k} style=${k === "name" ? {} : { textAlign: "right" }}><button className="btn ghost sm" style=${{ padding: 0, fontWeight: 600 }} onClick=${() => { if (sort === k) setAsc(!asc); else { setSort(k); setAsc(k === "name"); } }}>${l}${sort === k ? (asc ? " ▴" : " ▾") : ""}</button></th>`;
  const num = { textAlign: "right", whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" };
  const cells = x => { const none = x.netKnown === 0 && x.net > 0; return cols.map(([k]) => html`<td key=${k} style=${{ ...num, ...(k === "profit" ? { fontWeight: 650, color: x.profit < 0 ? "var(--red)" : undefined } : {}) }}>${k === "qty" ? x.qty.toLocaleString() : none && !["net", "fee"].includes(k) ? html`<span className="muted">-</span>` : k === "margin" ? plPct(x.margin) : plWon(x[k])}${k === "profit" && !none && x.unknown > 0 ? html`<div className="muted" style=${{ fontWeight: 400, fontSize: 12 }}>일부 제외</div>` : ""}</td>`); };
  const tile = (n, l, old, now, cls) => html`<div className=${"kpi " + (cls || "")} style=${{ cursor: "default" }}><div className="n" style=${{ fontSize: 22 }}>${n}</div><div className="l">${l}</div>${v.hasOld && old > 0 && html`<div className="muted" style=${{ fontSize: 12.5 }}>직전 ${len}일보다 ${plPct(now / old - 1, true)}</div>`}</div>`;
  return html`<div>
    <div className="row" style=${{ marginBottom: 4 }}><${Period} keys=${["1", "7", "30", "month", "prev"]} preset=${preset} range=${range} onChange=${(k, r) => { setPreset(k); setRange(r); }} /><span className="sp"></span><${PlSync} m=${m} /></div>
    ${err && html`<div className="card warn">${err}</div>`}${!err && !v && html`<div className="card empty">불러오는 중…</div>`}
    ${v && html`<div>
      <div className="kpis">${tile(v.cur.qty.toLocaleString() + "개", "판매량", v.old.qty, v.cur.qty)}${tile(plWon(v.cur.net), "매출 (내 쿠폰 할인 뺀 금액)", v.old.net, v.cur.net)}${tile(plWon(v.cur.profit), "순이익 (광고비 빼기 전)", v.old.profit, v.cur.profit, v.cur.profit < 0 ? "red" : "blue")}
        <div className="kpi" style=${{ cursor: "default" }}><div className="n" style=${{ fontSize: 22 }}>${plPct(v.cur.margin)}</div><div className="l">마진율</div>${v.hasOld && v.old.margin != null && html`<div className="muted" style=${{ fontSize: 12.5 }}>직전 ${len}일 ${plPct(v.old.margin)}</div>`}</div></div>
      ${v.miss.net > 0 && html`<div className="card warn row"><span><b>도매가를 모르는 매출 ${plWon(v.miss.net)}</b>은 순이익과 마진율에서 뺐습니다. 도매가를 넣으면 바로 포함됩니다.</span><button className="btn sm" onClick=${() => go("pl_cost")}>도매가 넣기</button></div>`}
      ${v.rg.net > 0 && html`<div className="muted" style=${{ marginBottom: 12 }}>로켓그로스 매출 ${plWon(v.rg.net)}은 입출고·배송 비용을 몰라 순이익에서 뺐습니다. 도매가 관리에서 그로스 비용을 넣으면 포함됩니다.</div>`}
      <div className="card"><div className="card-head"><h3>일별 ${chart === "profit" ? "순이익" : chart === "net" ? "매출" : "판매량"}</h3><div className="filters" style=${{ margin: 0 }}>${[["profit", "순이익"], ["net", "매출"], ["qty", "판매량"]].map(([k, l]) => html`<button key=${k} className=${"chip" + (chart === k ? " on" : "")} onClick=${() => setChart(k)}>${l}</button>`)}</div></div>
        <${DayBars} days=${v.days} values=${v.daily.map(x => x[chart])} format=${chart === "qty" ? n => n.toLocaleString() + "개" : plWon} label="일별 그래프" /></div>
      <div className="card"><div className="toolbar"><div className="filters">${[...Object.entries(PL_GROUP).map(([k, g]) => [k, g.l]), ["day", "일별"], ["month", "월별"]].map(([k, l]) => html`<button key=${k} className=${"chip" + (group === k ? " on" : "")} onClick=${() => { setGroup(k); setOpen(null); const t = k === "day" || k === "month"; if (t) { setSort("name"); setAsc(false); } else if (sort === "name") { setSort("profit"); setAsc(false); } }}>${l}</button>`)}</div>
          ${!time && html`<input className="in search" placeholder="상품명 검색" value=${q} onChange=${e => setQ(e.target.value)} />`}</div>
        <div className="scroll"><table className="tbl"><thead><tr>${head("name", time ? "기간" : "상품")}${cols.map(([k, l]) => head(k, l))}</tr></thead><tbody>
          ${list.map(x => { const can = group === "item" || group === "prod", isOpen = can && open === x.key, sub = {}; if (isOpen) x.l.forEach(l => (sub[l.vid] = sub[l.vid] || []).push(l));
            return html`<${React.Fragment} key=${x.key}><tr style=${can ? { cursor: "pointer" } : {}} onClick=${() => can && setOpen(isOpen ? null : x.key)}><td><${PlName} name=${x.name + (can ? (isOpen ? " ▴" : " ▾") : "")} sub=${x.sub} /></td>${cells(x)}</tr>
              ${isOpen && Object.entries(sub).map(([id, l]) => ({ id, o: l[0].o, ...PL.sum(l) })).sort((a, b) => b.net - a.net).map(s => html`<tr key=${s.id} style=${{ background: "#fafbfc" }}><td style=${{ paddingLeft: 24 }}>${s.o.item_name || "옵션"}${group === "item" && html`<div className="muted" style=${{ fontSize: 12 }}>${short(s.o.product_name, 44)}</div>`}</td>${cells(s)}</tr>`)}<//>`; })}
          ${!list.length && html`<tr><td colSpan="9" className="empty">이 기간에 판매가 없습니다</td></tr>`}</tbody></table></div>
        <p className="muted">순이익 = 판매액 − 내 쿠폰 할인 − 쿠팡 수수료(${Number(m.setting.fee_rate)}% + 부가세) − 도매가 − 배송비 − 부가세(남은 금액의 1/11). 광고비, 반품 배송비, 도서산간 추가비는 아직 빠져 있습니다.</p></div></div>`}
  </div>`;
}

// ───────── 판매 추이 ─────────
const PL_TREND = { down: ["하락", "b-red", 0], maybe: ["하락 의심", "b-amber", 1], flat: ["비슷", "b-gray", 3], up: ["상승", "b-green", 4], few: ["판매 적음", "b-gray", 5] };
// 판매가 바뀐 까닭의 단서: 셀러보드가 아는 것만 말한다
function plClues(lines, days, group) {
  const h = Math.floor(days.length / 2), A = new Set(days.slice(0, h)), B = new Set(days.slice(-h)), out = [], opt = {};
  lines.forEach(l => { const o = opt[l.vid] = opt[l.vid] || { o: l.o, a: { q: 0, g: 0, c: 0 }, b: { q: 0, g: 0, c: 0 } }, t = A.has(l.day) ? o.a : B.has(l.day) ? o.b : null; if (t) { t.q += l.qty; t.g += l.gross; t.c += l.coupon; } });
  const both = Object.values(opt).filter(o => o.a.q >= 3 && o.b.q >= 3).sort((x, y) => y.a.q - x.a.q).slice(0, 3);
  both.forEach(o => { const p1 = o.a.g / o.a.q, p2 = o.b.g / o.b.q, c1 = o.a.c / o.a.q, c2 = o.b.c / o.b.q, n = o.o.item_name || "옵션";
    if (Math.abs(p2 / p1 - 1) >= 0.02) out.push(`${n} 평균 판매가 ${plWon(p1)} → ${plWon(p2)} (${p2 > p1 ? "오름" : "내림"})`);
    if (Math.abs(c2 - c1) >= 300) out.push(`${n} 1개당 내 쿠폰 할인 ${plWon(c1)} → ${plWon(c2)} (${c2 > c1 ? "늘어남" : "줄어듦"})`); });
  const sold = new Set(lines.map(l => l.day)); let z = 0; for (let i = days.length - 1; i >= 0 && !sold.has(days[i]); i--) z++;
  if (z >= 3) out.push(`최근 ${z}일 동안 판매가 없습니다. 품절이나 판매중지인지 확인해 보세요.`);
  if (group === "item") { const P = {}; lines.forEach(l => { const k = PL.norm(l.o.product_name), t = P[k] = P[k] || { a: 0, b: 0 }; if (A.has(l.day)) t.a += l.qty; else if (B.has(l.day)) t.b += l.qty; });
    const e = Object.entries(P); if (e.length > 1) e.filter(([, t]) => Math.abs(t.b - t.a) >= 5).sort((x, y) => Math.abs(y[1].b - y[1].a) - Math.abs(x[1].b - x[1].a)).slice(0, 4).forEach(([k, t]) => out.push(`'${short(k, 34)}' ${t.a}개 → ${t.b}개`)); }
  return out;
}
function TrendPage({ store, products }) {
  const [preset, setPreset] = useState("14"), [range, setRange] = useState(plRange("14")), [group, setGroup] = useState("item"), [metric, setMetric] = useState("qty"), [only, setOnly] = useState("ALL"), [open, setOpen] = useState(null), [q, setQ] = useState("");
  const { model: m, rows, err } = usePl(store, products, range[0], range[1]);
  const v = useMemo(() => {
    if (!m || !rows) return null;
    const days = PL.days(range[0], range[1]), at = Object.fromEntries(days.map((d, i) => [d, i])), g = PL_GROUP[group], G = {}, all = rows.map(m.calc);
    all.forEach(x => { const k = g.key(x.o), t = G[k] = G[k] || { key: k, name: g.name(x.o), sub: g.sub(x.o), l: [], qty: days.map(() => 0), net: days.map(() => 0) }; t.l.push(x); t.qty[at[x.day]] += x.qty; t.net[at[x.day]] += x.net; });
    const tot = { qty: days.map(() => 0), net: days.map(() => 0) }; all.forEach(x => { tot.qty[at[x.day]] += x.qty; tot.net[at[x.day]] += x.net; });
    const list = Object.values(G).map(t => ({ ...t, t: PL.trend(t.qty), sales: t.net.reduce((a, b) => a + b, 0) })).sort((a, b) => PL_TREND[a.t.k][2] - PL_TREND[b.t.k][2] || b.sales - a.sales);
    return { days, tot, list, t: PL.trend(tot.qty) };
  }, [m, rows, range, group]);
  const h = v ? Math.floor(v.days.length / 2) : 0, unit = metric === "qty" ? n => Math.round(n).toLocaleString() + "개" : plWon;
  const count = k => v.list.filter(x => x.t.k === k).length;
  const list = v ? v.list.filter(x => (only === "ALL" || x.t.k === only) && (!q || (x.name + x.sub).toLowerCase().includes(q.toLowerCase()))) : [];
  return html`<div>
    <div className="row" style=${{ marginBottom: 14 }}><${Period} keys=${["7", "14", "30", "60"]} preset=${preset} range=${range} onChange=${(k, r) => { setPreset(k); setRange(r); setOpen(null); }} /><span className="sp"></span><${PlSync} m=${m} /></div>
    ${err && html`<div className="card warn">${err}</div>`}${!err && !v && html`<div className="card empty">불러오는 중…</div>`}
    ${v && html`<div>
      <div className="card"><div className="card-head"><h3>전체 일별 ${metric === "qty" ? "판매량" : "매출"}</h3><div className="filters" style=${{ margin: 0 }}>${[["qty", "판매량"], ["net", "매출"]].map(([k, l]) => html`<button key=${k} className=${"chip" + (metric === k ? " on" : "")} onClick=${() => setMetric(k)}>${l}</button>`)}</div></div>
        <${DayBars} days=${v.days} values=${v.tot[metric]} format=${unit} label="전체 일별 그래프" /></div>
      <div className="card"><div className="toolbar"><div className="filters">${[["ALL", `전체 ${v.list.length}`], ...["down", "maybe", "flat", "up", "few"].map(k => [k, `${PL_TREND[k][0]} ${count(k)}`])].map(([k, l]) => html`<button key=${k} className=${"chip" + (only === k ? " on" : "")} onClick=${() => setOnly(k)}>${l}</button>`)}</div>
          <select className="in" aria-label="묶어 보기" value=${group} onChange=${e => { setGroup(e.target.value); setOpen(null); }}>${Object.entries(PL_GROUP).map(([k, g]) => html`<option key=${k} value=${k}>${g.l}</option>`)}</select>
          <input className="in search" placeholder="상품명 검색" value=${q} onChange=${e => setQ(e.target.value)} /></div>
        <p className="muted" style=${{ marginTop: 0 }}>${h ? `앞 ${h}일(${plDay(v.days[0])}~${plDay(v.days[h - 1])})과 뒤 ${h}일(${plDay(v.days[v.days.length - h])}~${plDay(v.days[v.days.length - 1])})의 하루 평균 판매량을 비교합니다. 20% 넘게 줄면 '하락', 판매가 적어 우연일 수 있으면 '하락 의심'입니다.` : "기간을 이틀 이상으로 정해 주세요."}</p>
        <div className="scroll"><table className="tbl"><thead><tr><th>상품</th><th>흐름</th><th>일별 ${metric === "qty" ? "판매량" : "매출"}</th><th style=${{ textAlign: "right" }}>하루 평균</th><th style=${{ textAlign: "right" }}>변화</th><th style=${{ textAlign: "right" }}>기간 매출</th></tr></thead><tbody>
          ${list.map(x => { const isOpen = open === x.key, T = PL_TREND[x.t.k], num = { textAlign: "right", whiteSpace: "nowrap" }; return html`<${React.Fragment} key=${x.key}><tr style=${{ cursor: "pointer" }} onClick=${() => setOpen(isOpen ? null : x.key)}><td><${PlName} name=${x.name + (isOpen ? " ▴" : " ▾")} sub=${x.sub} /></td><td><span className=${"badge " + T[1]}>${T[0]}</span></td><td><${Spark} values=${x[metric]} /></td>
              <td style=${num}>${x.t.a.toFixed(1)} → <b>${x.t.b.toFixed(1)}개</b></td><td style=${num}>${x.t.change == null ? "새로 팔림" : plPct(x.t.change, true)}</td><td style=${num}>${plWon(x.sales)}</td></tr>
            ${isOpen && html`<tr><td colSpan="6" style=${{ background: "#fafbfc" }}><${DayBars} days=${v.days} values=${x[metric]} format=${unit} height=${170} label=${x.name} />
              ${(() => { const c = plClues(x.l, v.days, group); return html`<div style=${{ marginTop: 8 }}><b>같은 기간에 달라진 점</b>${c.length ? html`<ul style=${{ margin: "4px 0", paddingLeft: 18 }}>${c.map((s, i) => html`<li key=${i}>${s}</li>`)}</ul>` : html`<div className="muted">가격·쿠폰은 그대로입니다. 노출 순위, 경쟁 상품, 후기 쪽을 Wing에서 확인해 보세요.</div>`}</div>`; })()}</td></tr>`}<//>`; })}
          ${!list.length && html`<tr><td colSpan="6" className="empty">조건에 맞는 상품이 없습니다</td></tr>`}</tbody></table></div></div></div>`}
  </div>`;
}

// ───────── 도매가 관리 ─────────
function CostForm({ store, item, cur, onDone, onCancel }) {
  const s = v => v == null ? "" : String(v), [f, setF] = useState({ unit_cost: s(cur && cur.unit_cost), ship_fee: s(cur && cur.ship_fee), rg_fee: s(cur && cur.rg_fee), from: cur ? PL.ymd(new Date()) : "2000-01-01" }), [busy, setBusy] = useState(false);
  const bad = f.unit_cost === "" || f.ship_fee === "" ? "도매가와 배송비를 넣어 주세요 (없으면 0)" : "";
  async function save() {
    setBusy(true); const { error } = await sb.from("pl_costs").upsert({ store_id: store.id, item_key: item.key, valid_from: f.from, unit_cost: Number(f.unit_cost), ship_fee: Number(f.ship_fee), rg_fee: f.rg_fee === "" ? null : Number(f.rg_fee), source: "직접 입력", updated_at: new Date().toISOString() }, { onConflict: "store_id,item_key,valid_from" });
    setBusy(false); if (error) alert(plErr(error)); else onDone();
  }
  const inp = (k, l, w) => html`<div className="field"><label>${l}</label><input className="in" inputMode="numeric" style=${{ width: w || 130 }} value=${f[k]} onChange=${e => setF({ ...f, [k]: e.target.value.replace(/[^\d]/g, "").slice(0, 8) })} /></div>`;
  return html`<div className="row" style=${{ alignItems: "flex-end" }}>${inp("unit_cost", "1개 도매가 (부가세 포함)", 170)}${inp("ship_fee", "주문 1건 배송비", 130)}${inp("rg_fee", "로켓그로스 1개당 비용 (선택)", 190)}
    <div className="field"><label>언제부터</label><div className="row"><select className="in" value=${f.from === "2000-01-01" ? "all" : "day"} onChange=${e => setF({ ...f, from: e.target.value === "all" ? "2000-01-01" : PL.ymd(new Date()) })}><option value="all">처음부터</option><option value="day">날짜 지정</option></select>${f.from !== "2000-01-01" && html`<input className="in" type="date" value=${f.from} onChange=${e => e.target.value && setF({ ...f, from: e.target.value })} />`}</div></div>
    <div className="field"><div className="row"><button className="btn pri" disabled=${busy || !!bad} title=${bad} onClick=${save}>저장</button><button className="btn ghost" onClick=${onCancel}>취소</button></div></div></div>`;
}
function CostPage({ store, products, reloadProducts }) {
  const [range] = useState([PL.add(PL.ymd(new Date()), -60), PL.ymd(new Date())]), { model: m, rows, err, reload } = usePl(store, products, range[0], range[1]);
  const [edit, setEdit] = useState(null), [link, setLink] = useState(null), [opts, setOpts] = useState(null), [fee, setFee] = useState(null), [allUn, setAllUn] = useState(false);
  const v = useMemo(() => {
    if (!m || !rows) return null;
    const net = {}, I = {}, U = {}; rows.forEach(r => net[r.vendor_item_id] = (net[r.vendor_item_id] || 0) + r.gross - r.coupon);
    products.forEach(p => { if (p.supplier === "skip") return; const k = PL.itemKey(p); I[k] = I[k] || { key: k, p, names: [], opts: [], net: 0 }; I[k].names.push(p.coupang_name); });
    Object.values(m.opt).forEach(o => { const n = net[o.vendor_item_id] || 0; if (o.key && I[o.key]) { I[o.key].opts.push(o); I[o.key].net += n; } else if (!o.key && n > 0) { const k = PL.norm(o.product_name); U[k] = U[k] || { name: k, net: 0 }; U[k].net += n; } });
    Object.values(I).forEach(it => { const cnt = {}; it.opts.forEach(o => { const c = PL.content(o.item_name); if (c) cnt[c] = (cnt[c] || 0) + 1; }); const main = (Object.entries(cnt).sort((a, b) => b[1] - a[1])[0] || [""])[0];
      it.opts.forEach(o => { const c = PL.content(o.item_name); o.odd = !o.units && !!c && c.replace(/\D/g, "") !== main.replace(/\D/g, ""); }); it.odd = it.opts.filter(o => o.odd && net[o.vendor_item_id]).length; it.cur = m.costOf(it.key, PL.ymd(new Date())); it.hist = m.costs[it.key] || []; });
    return { items: Object.values(I).sort((a, b) => (a.cur ? 1 : 0) - (b.cur ? 1 : 0) || b.net - a.net), un: Object.values(U).sort((a, b) => b.net - a.net), net };
  }, [m, rows, products]);
  async function setUnits(o, n) { if (!(n >= 1 && n <= 1000)) return; const { error } = await sb.from("pl_options").update({ units: n }).match({ store_id: store.id, vendor_item_id: o.vendor_item_id }); if (error) alert(plErr(error)); else reload(); }
  async function del(c) { if (!confirm(`${c.valid_from === "2000-01-01" ? "처음부터" : c.valid_from + "부터"} 적용한 도매가 ${plWon(c.unit_cost)}을 지울까요?`)) return; const { error } = await sb.from("pl_costs").delete().match({ id: c.id, store_id: store.id }); if (error) alert(plErr(error)); else reload(); }
  async function saveFee() { const n = Number(fee); if (!(n >= 0 && n <= 50)) { alert("0~50 사이로 적어 주세요"); return; } const { error } = await sb.from("pl_settings").upsert({ store_id: store.id, fee_rate: n }, { onConflict: "store_id" }); if (error) alert(plErr(error)); else { setFee(null); reload(); } }
  if (err) return html`<div className="card warn">${err}</div>`; if (!v) return html`<div className="card empty">불러오는 중…</div>`;
  const noCost = v.items.filter(x => !x.cur && x.net > 0).length;
  return html`<div>
    ${v.un.length > 0 && html`<div className="card warn"><h3>도매처를 모르는 상품 ${v.un.length}개</h3><p className="muted">최근 60일에 팔렸지만 상품 목록에 없습니다. 도매처와 상품코드를 정하면 손익에 들어갑니다. (발주 파일의 상품 목록에도 함께 추가됩니다)</p>
      ${(allUn ? v.un : v.un.slice(0, 3)).map(u => html`<div key=${u.name} className="ua-row"><div className="ua-name"><b>${u.name}</b> <span className="muted">매출 ${plWon(u.net)}</span></div>${link === u.name ? html`<${ProductForm} storeId=${store.id} compact init=${{ coupang_name: u.name, supplier: OP_SUP[0][0], code: "", order_name: "", note: "" }} onSaved=${() => { setLink(null); reloadProducts(); }} onCancel=${() => setLink(null)} />` : html`<button className="btn sm" onClick=${() => setLink(u.name)}>도매처 정하기</button>`}</div>`)}${v.un.length > 3 && html`<button className="btn ghost sm" onClick=${() => setAllUn(!allUn)}>${allUn ? "접기 ▴" : `${v.un.length - 3}개 더 보기 ▾`}</button>`}</div>`}
    <div className="card"><div className="card-head"><h3>도매가 · 배송비${noCost ? html` <span className="badge b-red">입력 필요 ${noCost}</span>` : ""}</h3>
        ${fee == null ? html`<span className="muted">쿠팡 수수료 ${Number(m.setting.fee_rate)}% (부가세 별도)</span><button className="btn sm" onClick=${() => setFee(String(Number(m.setting.fee_rate)))}>바꾸기</button>` : html`<input className="in" style=${{ width: 70, padding: "4px 8px" }} aria-label="수수료율" value=${fee} onChange=${e => setFee(e.target.value)} />%<button className="btn pri sm" onClick=${saveFee}>저장</button><button className="btn ghost sm" onClick=${() => setFee(null)}>취소</button>`}</div>
      <div className="scroll"><table className="tbl"><thead><tr><th>도매 상품</th><th>도매처</th><th style=${{ textAlign: "right" }}>1개 도매가</th><th style=${{ textAlign: "right" }}>배송비</th><th>적용</th><th style=${{ textAlign: "right" }}>60일 매출</th><th></th></tr></thead><tbody>
        ${v.items.map(it => { const c = it.cur, num = { textAlign: "right", whiteSpace: "nowrap" }; return html`<${React.Fragment} key=${it.key}><tr><td><${PlName} name=${it.p.order_name || it.p.coupang_name} sub=${`쿠팡 상품 ${it.names.length}개`} />
            <button className="btn ghost sm" style=${{ padding: "2px 0" }} onClick=${() => setOpts(opts === it.key ? null : it.key)}>옵션 ${it.opts.length}개 ${opts === it.key ? "▴" : "▾"}</button>${it.odd > 0 && html` <span className="badge b-amber">수량 확인 ${it.odd}</span>`}</td>
            <td><${SupBadge} k=${it.p.supplier} /><div className="mono muted">${it.p.code || ""}</div></td><td style=${num}>${c ? html`<b>${plWon(c.unit_cost)}</b>` : html`<span className="badge b-red">입력 필요</span>`}</td><td style=${num}>${c ? plWon(c.ship_fee) : "-"}${c && c.rg_fee != null && html`<div className="muted">그로스 ${plWon(c.rg_fee)}</div>`}</td>
            <td className="muted">${it.hist.map(h => html`<div key=${h.id} className="nowrap">${h.valid_from === "2000-01-01" ? "처음부터" : h.valid_from + "부터"}${it.hist.length > 1 ? " " + plWon(h.unit_cost) : ""} <button className="btn ghost sm" style=${{ padding: "0 4px" }} title="이 도매가 지우기" onClick=${() => del(h)}>×</button><div style=${{ fontSize: 12 }}>${h.source || ""}</div></div>`)}</td>
            <td style=${num}>${plWon(it.net)}</td><td><button className=${"btn sm" + (c ? "" : " pri")} onClick=${() => setEdit(edit === it.key ? null : it.key)}>${c ? "바꾸기" : "입력"}</button></td></tr>
          ${edit === it.key && html`<tr><td colSpan="7" style=${{ background: "#fafbfc" }}><${CostForm} store=${store} item=${it} cur=${c} onDone=${() => { setEdit(null); reload(); }} onCancel=${() => setEdit(null)} /></td></tr>`}
          ${opts === it.key && html`<tr><td colSpan="7" style=${{ background: "#fafbfc" }}><div className="muted" style=${{ marginBottom: 6 }}>옵션 하나에 도매 상품이 몇 개 들어가는지입니다. 옵션 이름의 '○개'로 읽었고, 다르면 고쳐 주세요.</div>
            ${it.opts.slice().sort((a, b) => (b.odd ? 1 : 0) - (a.odd ? 1 : 0) || (v.net[b.vendor_item_id] || 0) - (v.net[a.vendor_item_id] || 0)).map(o => html`<div key=${o.vendor_item_id + "-" + o.n} className="row" style=${{ padding: "4px 0" }}><input className="in" style=${{ width: 64, padding: "3px 8px" }} type="number" min="1" aria-label="도매 상품 수" defaultValue=${o.n} onBlur=${e => { const n = Number(e.target.value); if (n !== o.n) setUnits(o, n); }} />개
              <b>${o.item_name || "옵션 이름 없음"}</b>${o.odd && html`<span className="badge b-amber">용량이 다름, 확인</span><button className="btn sm" onClick=${() => setUnits(o, o.n)}>${o.n}개 맞음</button>`}<span className="muted">${short(o.product_name, 40)}</span></div>`)}</td></tr>`}<//>`; })}</tbody></table></div>
      <p className="muted">도매가가 바뀌면 '바꾸기'에서 바뀐 날짜를 정해 저장하세요. 그 전 판매는 예전 도매가로 계산합니다.</p></div>
  </div>`;
}
