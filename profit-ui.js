// 손익 분석 · 판매 추이 (도매가는 상품 목록 화면에서 함께 관리)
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
  // 반품 1건의 비용: 나갔다 돌아온 판매자 귀책은 왕복 택배비, 거기에 직접 적은 훼손 손실. 나가지 않은 건(출고중지)과 철회는 뺀다.
  back(r, known, fee) {
    if (r.release_status === "S" || r.pickup_state === "STOPPED" || r.fault_by === "WITHDRAWN") return null;
    const rship = r.fault_by === "VENDOR" ? fee : 0, rloss = r.loss_amount || 0, ret = rship + rloss;
    return { qty: 0, orders: 0, gross: 0, coupon: 0, net: 0, fee: 0, goods: 0, ship: 0, vat: 0, ret, rship, rloss, rn: 1, rv: r.fault_by === "VENDOR" ? 1 : 0, retOut: known ? 0 : ret, profit: known ? -ret : 0, known, netKnown: 0, channel: "ret" };
  },
  // 직접 적은 비용을 기간의 날짜에 똑같이 나눈다
  spread(e, known) {
    const days = PL.days(e.day_from, e.day_to), v = e.amount / days.length, ad = e.kind === "ad" ? v : 0, ret = v - ad;
    return days.map(day => ({ day, qty: 0, orders: 0, gross: 0, coupon: 0, net: 0, fee: 0, goods: 0, ship: 0, vat: 0, ad, adOut: known ? 0 : ad, ret, rloss: ret, retOut: known ? 0 : ret, profit: known ? -v : 0, known, netKnown: 0, channel: "exp" }));
  },
  // 리뷰 작업 q건의 지출. 돌려준 돈도 매출로 신고되므로 부가세를 낸다(수수료·배송비·보낸 상품의 부가세는 공제, 리뷰 수수료는 공제 안 함).
  reviewCost(q, price, commission, feeRate, ship, goods) {
    const rfee = price * q * feeRate / 100 * 1.1, rship2 = ship * q, rcom = commission * q, rgoods = goods * q, rvat = Math.max(0, (price * q - rfee - rship2 - rgoods) / 11);
    return { rfee, rship2, rcom, rgoods, rvat, rev: rfee + rship2 + rcom + rgoods + rvat };
  },
  sum(list) {
    const t = { rev: 0, rq: 0, revNet: 0, revOut: 0, rfee: 0, rship2: 0, rcom: 0, rgoods: 0, rvat: 0, ad: 0, adOut: 0, ret: 0, rship: 0, rloss: 0, rn: 0, rv: 0, retOut: 0, qty: 0, orders: 0, gross: 0, coupon: 0, net: 0, fee: 0, goods: 0, ship: 0, vat: 0, profit: 0, netKnown: 0, unknown: 0 };
    list.forEach(x => { ["qty", "orders", "gross", "coupon", "net", "fee", "goods", "ship", "vat", "profit", "netKnown", "ret", "rship", "rloss", "rn", "rv", "retOut", "ad", "adOut", "rev", "rq", "revNet", "revOut", "rfee", "rship2", "rcom", "rgoods", "rvat"].forEach(k => t[k] += x[k] || 0); if (!x.known) t.unknown += x.net; });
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

// 아직 만들지 않은 표는 null (SQL 안내를 보여준다)
const plNoTable = e => { if (/find the table|does not exist/.test(e.message || "")) return null; throw e; };
async function plAll(table, storeId, tune) {
  const out = [];
  for (let i = 0; ; i += 1000) {
    let q = sb.from(table).select("*").eq("store_id", storeId); q = tune ? tune(q) : q;
    const { data, error } = await q.range(i, i + 999); if (error) throw error;
    out.push(...data); if (data.length < 1000) return out;
  }
}
// 공통 자료: 옵션·도매가·설정 + 필요한 날짜의 판매
function usePl(store, products, from, to, withBack) {
  const [backs, setBacks] = useState([]), [exps, setExps] = useState([]), [revs, setRevs] = useState([]), [base, setBase] = useState(null), [rows, setRows] = useState(null), [err, setErr] = useState(""), [n, setN] = useState(0);
  useEffect(() => { let on = true; setErr("");
    Promise.all([plAll("pl_options", store.id, q => q.order("vendor_item_id")), plAll("pl_costs", store.id, q => q.order("id")), plAll("pl_settings", store.id, q => q.order("store_id"))])
      .then(([o, c, s]) => on && setBase({ options: o, costs: c, setting: s[0] || { fee_rate: 10.6 } })).catch(e => on && setErr(plErr(e))); return () => { on = false; }; }, [store.id, n]);
  useEffect(() => { let on = true; if (!from || !to || from > to) return; setRows(null);
    Promise.all([plAll("pl_daily", store.id, q => q.gte("day", from).lte("day", to).order("day").order("vendor_item_id").order("channel")),
      withBack ? plAll("cs_returns", store.id, q => q.gte("return_created_at", from + "T00:00:00+09:00").lte("return_created_at", to + "T23:59:59+09:00").order("receipt_id")) : [],
      withBack ? plAll("pl_expenses", store.id, q => q.lte("day_from", to).gte("day_to", from).order("id")).catch(plNoTable) : [],
      withBack ? plAll("pl_reviews", store.id, q => q.lte("day_from", to).gte("day_to", from).order("id")).catch(plNoTable) : []]).then(([r, b, x, w]) => { if (on) { setBacks(b); setExps(x); setRevs(w); setRows(r); } }).catch(e => on && setErr(plErr(e))); return () => { on = false; }; }, [store.id, from, to, n]);
  const model = useMemo(() => {
    if (!base) return null;
    const byName = {}; products.forEach(p => byName[PL.norm(p.coupang_name)] = p);
    const costs = {}; base.costs.forEach(c => (costs[c.item_key] = costs[c.item_key] || []).push(c)); Object.values(costs).forEach(l => l.sort((a, b) => a.valid_from < b.valid_from ? -1 : 1));
    const opt = {}; base.options.forEach(o => { const p = byName[PL.norm(o.product_name)]; opt[o.vendor_item_id] = { ...o, prod: p, key: p ? PL.itemKey(p) : null, n: o.units || PL.parseUnits(o.item_name) }; });
    const costOf = (key, day) => { const l = costs[key]; if (!l) return null; let hit = l[0]; l.forEach(c => { if (c.valid_from <= day) hit = c; }); return hit; };
    const calc = r => { const o = opt[r.vendor_item_id] || { n: 1, key: null, product_name: "이름 없는 상품" }; return { ...PL.line(r, o.key && costOf(o.key, r.day), o.n, Number(base.setting.fee_rate)), day: r.day, vid: r.vendor_item_id, channel: r.channel, o }; };
    const back = r => {
      const day = new Date(new Date(r.return_created_at).getTime() + 324e5).toISOString().slice(0, 10), [, name, item] = (r.product_name || "").match(/^(.*?)(?:,([^,]*))?$/) || [];
      let o = opt[r.vendor_item_id];
      if (!o) { const p = byName[PL.norm(name)]; o = { vendor_item_id: r.vendor_item_id || "r" + r.receipt_id, product_name: name || "이름 없는 상품", item_name: item || "", prod: p, key: p ? PL.itemKey(p) : null, n: 1 }; }
      const x = PL.back(r, !!(o.key && costOf(o.key, day)), base.setting.return_fee ?? 6000); return x && { ...x, day, vid: o.vendor_item_id, o };
    };
    const spend = e => {
      const name = PL.norm(e.product_name), p = byName[name];
      const o = name ? { vendor_item_id: "x" + name, product_name: name, item_name: "상품 전체에 쓴 비용", prod: p, key: p ? PL.itemKey(p) : null, n: 1 } : { vendor_item_id: "x", product_name: "공통 비용 (전체 상품)", item_name: "", key: null, n: 1, common: true };
      return PL.spread(e, !name || !!(o.key && costOf(o.key, e.day_to))).map(x => ({ ...x, vid: o.vendor_item_id, o }));
    };
    // 리뷰 작업: 산 금액은 그대로 돌려주므로 그 주문을 판매에서 빼고, 쿠팡 수수료·배송비·리뷰 수수료·부가세(실제 상품을 보냈으면 도매가도)만 지출로 잡는다
    const review = e => PL.days(e.day_from, e.day_to).flatMap((day, i, all) => {
      const q = Math.floor((i + 1) * e.qty / all.length) - Math.floor(i * e.qty / all.length); if (!q) return [];
      const a = calc({ vendor_item_id: e.vendor_item_id, day, channel: "mp", qty: -q, orders: -q, gross: -e.price * q, coupon: 0 }), c = a.o.key && costOf(a.o.key, day);
      const k = PL.reviewCost(q, e.price, e.commission, Number(base.setting.fee_rate), c ? c.ship_fee : 0, c && e.goods_sent ? c.unit_cost * a.o.n : 0), rev = k.rev;
      return [a, { qty: 0, orders: 0, gross: 0, coupon: 0, net: 0, fee: 0, goods: 0, ship: 0, vat: 0, ...k, rq: q, revNet: e.price * q, revOut: a.known ? 0 : rev, profit: a.known ? -rev : 0, known: a.known, netKnown: 0, channel: "rev", day, vid: a.vid, o: a.o }];
    });
    return { ...base, opt, costs, costOf, calc, back, spend, review };
  }, [base, products]);
  return { model, rows, backs, exps, revs, err, reload: () => setN(x => x + 1) };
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

const PlName = ({ name, sub }) => html`<div className="pname" style=${{ minWidth: 200, maxWidth: 420 }}>${name}</div>${sub && html`<div className="muted" style=${{ fontSize: 12.5 }}>${sub}</div>`}`;
const plTitle = o => o.prod ? (o.prod.order_name || o.product_name) : o.product_name;
// 묶어 보기: 같은 도매 상품 / 쿠팡 상품 / 옵션
const PL_GROUP = {
  prod: { l: "쿠팡 상품별", key: o => PL.norm(o.product_name), name: o => o.product_name, sub: o => o.common ? "" : o.prod ? supLabel(o.prod.supplier) + " · " + (o.prod.order_name || "") : "도매처 연결 안 됨" },
  opt: { l: "옵션별", key: o => String(o.vendor_item_id), name: o => o.product_name, sub: o => o.item_name || "" },
  item: { l: "도매 상품별", key: o => o.key || "?" + PL.norm(o.product_name), name: plTitle, sub: o => o.common ? "" : o.prod ? supLabel(o.prod.supplier) + (o.prod.code && o.prod.code !== "-" ? " " + o.prod.code : "") : "도매처 연결 안 됨" },
};

// ───────── 손익 분석 ─────────
function ProfitPage({ store, products, go }) {
  const [preset, setPreset] = useState("30"), [range, setRange] = useState(plRange("30")), [group, setGroup] = useState("prod"), [chart, setChart] = useState("profit");
  const [sort, setSort] = useState("profit"), [asc, setAsc] = useState(false), [open, setOpen] = useState(null), [q, setQ] = useState("");
  const len = PL.days(range[0], range[1]).length, prevFrom = PL.add(range[0], -len);
  const { model: m, rows, backs, exps, revs, err, reload } = usePl(store, products, prevFrom, range[1], true);
  const [cutRev, setCutRev] = useState(() => { try { return localStorage.getItem("pl_cut_review") === "1"; } catch { return false; } });
  const flipRev = on => { setCutRev(on); try { localStorage.setItem("pl_cut_review", on ? "1" : "0"); } catch {} };
  async function setReturnFee() { const x = prompt("판매자 귀책 반품 1건당 왕복 택배비(원)를 적어 주세요.", String(m.setting.return_fee ?? 6000)); if (x == null) return; const n = Number(x.replace(/[,\s원]/g, "")); if (x.trim() === "" || !(n >= 0 && n <= 1000000)) { alert("숫자로 적어 주세요"); return; } const { error } = await sb.from("pl_settings").upsert({ store_id: store.id, return_fee: Math.round(n) }, { onConflict: "store_id" }); if (error) alert(plErr(error)); else reload(); }
  async function setFee() { const x = prompt("쿠팡 판매수수료율(%)을 적어 주세요. 부가세는 빼고 적습니다.", String(Number(m.setting.fee_rate))); if (x == null) return; const n = Number(x); if (x.trim() === "" || !(n >= 0 && n <= 50)) { alert("0~50 사이 숫자로 적어 주세요"); return; } const { error } = await sb.from("pl_settings").upsert({ store_id: store.id, fee_rate: n }, { onConflict: "store_id" }); if (error) alert(plErr(error)); else reload(); }
  const v = useMemo(() => {
    if (!m || !rows) return null;
    const all = [...rows.map(m.calc), ...backs.map(m.back).filter(Boolean), ...(exps || []).flatMap(m.spend), ...(cutRev ? (revs || []).flatMap(m.review) : [])], cur = all.filter(x => x.day >= range[0] && x.day <= range[1]), old = all.filter(x => x.day < range[0] && x.day >= prevFrom);
    const byDay = {}; cur.forEach(x => (byDay[x.day] = byDay[x.day] || []).push(x));
    const days = PL.days(range[0], range[1]), G = {}; let list;
    if (group === "month" || group === "day") { cur.forEach(x => { const k = group === "day" ? x.day : x.day.slice(0, 7); (G[k] = G[k] || { key: k, name: group === "day" ? `${plDay(k)} (${plWeek(k)})` : k.replace("-", "년 ") + "월", l: [] }).l.push(x); }); }
    else { const g = PL_GROUP[group]; cur.forEach(x => { const k = g.key(x.o); (G[k] = G[k] || { key: k, name: g.name(x.o), sub: g.sub(x.o), l: [] }).l.push(x); }); }
    list = Object.values(G).map(x => ({ ...x, ...PL.sum(x.l) }));
    const revIn = PL.sum((revs || []).flatMap(m.review).filter(x => x.channel === "rev" && x.day >= range[0] && x.day <= range[1]));
    return { revIn, cur: PL.sum(cur), old: PL.sum(old), hasOld: old.some(x => x.qty > 0), days, daily: days.map(d => PL.sum(byDay[d] || [])), list, rg: PL.sum(cur.filter(x => x.channel === "rg" && !x.known)), miss: PL.sum(cur.filter(x => x.channel !== "rg" && !x.known)) };
  }, [m, rows, backs, exps, revs, cutRev, range, group]);
  const cols = [["qty", "판매"], ["net", "매출(쿠폰 뺀)"], ["goods", "도매가"], ["ship", "배송비"], ["fee", "쿠팡 수수료"], ["vat", "부가세"], ["ret", "반품 비용"], ...(v && v.cur.rev > 0 ? [["rev", "리뷰 비용"]] : []), ...(v && v.cur.ad > 0 ? [["ad", "광고비"]] : []), ["profit", "순이익"], ["margin", "마진율"]];
  const time = group === "day" || group === "month";
  const list = v ? v.list.filter(x => !q || (x.name + (x.sub || "")).toLowerCase().includes(q.toLowerCase())).sort((a, b) => { const A = sort === "name" ? a.key : a[sort] ?? -1e15, B = sort === "name" ? b.key : b[sort] ?? -1e15; return (A < B ? -1 : A > B ? 1 : 0) * (asc ? 1 : -1); }) : [];
  const head = (k, l) => html`<th key=${k} style=${k === "name" ? {} : { textAlign: "right" }}><button className="btn ghost sm" style=${{ padding: 0, fontWeight: 600 }} onClick=${() => { if (sort === k) setAsc(!asc); else { setSort(k); setAsc(k === "name"); } }}>${l}${sort === k ? (asc ? " ▴" : " ▾") : ""}</button></th>`;
  const num = { textAlign: "right", whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" };
  const cells = x => { const none = x.netKnown === 0 && (x.net > 0 || x.retOut > 0 || x.adOut > 0 || x.revOut > 0); return cols.map(([k]) => html`<td key=${k} style=${{ ...num, ...(k === "profit" ? { fontWeight: 650, color: x.profit < 0 ? "var(--red)" : undefined } : {}) }}>${k === "qty" ? x.qty.toLocaleString() : none && !["net", "fee", "ret", "ad", "rev"].includes(k) ? html`<span className="muted">-</span>` : k === "margin" ? plPct(x.margin) : plWon(x[k])}${k === "ret" && x.rn > 0 ? html`<div className="muted" style=${{ fontSize: 12 }}>반품 ${x.rn}건</div>` : ""}${k === "profit" && !none && x.unknown > 0 ? html`<div className="muted" style=${{ fontWeight: 400, fontSize: 12 }}>일부 제외</div>` : ""}</td>`); };
  const tile = (n, l, old, now, cls) => html`<div className=${"kpi " + (cls || "")} style=${{ cursor: "default" }}><div className="n" style=${{ fontSize: 22 }}>${n}</div><div className="l">${l}</div>${v.hasOld && old > 0 && html`<div className="muted" style=${{ fontSize: 12.5 }}>직전 ${len}일보다 ${plPct(now / old - 1, true)}</div>`}</div>`;
  return html`<div>
    <div className="row" style=${{ marginBottom: 4 }}><${Period} keys=${["1", "7", "30", "month", "prev"]} preset=${preset} range=${range} onChange=${(k, r) => { setPreset(k); setRange(r); }} /><span className="sp"></span>
      ${revs && html`<label className="row nowrap muted" style=${{ cursor: "pointer", fontSize: 12.5, gap: 5 }} title="리뷰 비용 탭에 적은 주문을 판매량·매출에서 빼고, 그 지출을 순이익에서 뺍니다"><input type="checkbox" checked=${cutRev} onChange=${e => flipRev(e.target.checked)} />리뷰 작업 공제</label>`}</div>
    <div style=${{ margin: "6px 0 10px", fontSize: 12.5 }}><${PlSync} m=${m} />${v && v.revIn.rq > 0 && html`<span className="muted"> · 리뷰 작업 ${v.revIn.rq.toLocaleString()}건 ${cutRev ? html`공제함 (매출 ${plWon(v.revIn.revNet)}, 지출 <b>${plWon(v.revIn.rev)}</b>${v.revIn.revOut > 0 ? `, 이 중 ${plWon(v.revIn.revOut)}은 도매가를 몰라 순이익에 안 들어감` : ""})` : "포함됨"}</span>`}</div>
    ${err && html`<div className="card warn">${err}</div>`}${!err && !v && html`<div className="card empty">불러오는 중…</div>`}
    ${v && html`<div>
      <div className="kpis">${tile(v.cur.qty.toLocaleString() + "개", v.cur.rq > 0 ? "판매량 (리뷰 작업 제외)" : "판매량", v.old.qty, v.cur.qty)}${tile(plWon(v.cur.net), "매출 (내 쿠폰 할인 뺀 금액)", v.old.net, v.cur.net)}${tile(plWon(v.cur.profit), v.cur.ad > 0 ? `순이익 (적은 광고비 ${plWon(v.cur.ad)} 뺀 금액)` : "순이익 (광고비 빼기 전)", v.old.profit, v.cur.profit, v.cur.profit < 0 ? "red" : "blue")}
        <div className="kpi" style=${{ cursor: "default" }}><div className="n" style=${{ fontSize: 22 }}>${plPct(v.cur.margin)}</div><div className="l">마진율</div>${v.hasOld && v.old.margin != null && html`<div className="muted" style=${{ fontSize: 12.5 }}>직전 ${len}일 ${plPct(v.old.margin)}</div>`}</div></div>
      ${v.miss.net > 0 && html`<div className="card warn row"><span><b>도매가를 모르는 매출 ${plWon(v.miss.net)}</b>은 순이익과 마진율에서 뺐습니다. 상품 목록에서 도매가를 넣으면 바로 포함됩니다.</span><button className="btn sm" onClick=${() => go("products")}>도매가 넣기</button></div>`}
      ${v.rg.net > 0 && html`<div className="muted" style=${{ marginBottom: 12 }}>로켓그로스 매출 ${plWon(v.rg.net)}은 입출고·배송 비용을 몰라 순이익에서 뺐습니다. 상품 목록에서 그로스 비용을 넣으면 포함됩니다.</div>`}
      ${(v.cur.rn > 0 || v.cur.ret > 0) && html`<div className="muted" style=${{ marginBottom: 12 }}>반품 ${v.cur.rn}건 · 비용 <b>${plWon(v.cur.ret)}</b> = 판매자 귀책 ${v.cur.rv}건 × ${plWon(m.setting.return_fee ?? 6000)} + 훼손·로스 ${plWon(v.cur.rloss)}${v.cur.retOut > 0 ? ` (이 중 ${plWon(v.cur.retOut)}은 도매가를 모르는 상품이라 순이익에 아직 안 들어감)` : ""} <button className="btn ghost sm" onClick=${setReturnFee}>반품비 바꾸기</button></div>`}
      <div className="card"><div className="card-head"><h3>일별 ${chart === "profit" ? "순이익" : chart === "net" ? "매출" : "판매량"}</h3><div className="filters" style=${{ margin: 0 }}>${[["profit", "순이익"], ["net", "매출"], ["qty", "판매량"]].map(([k, l]) => html`<button key=${k} className=${"chip" + (chart === k ? " on" : "")} onClick=${() => setChart(k)}>${l}</button>`)}</div></div>
        <${DayBars} days=${v.days} values=${v.daily.map(x => x[chart])} format=${chart === "qty" ? n => n.toLocaleString() + "개" : plWon} label="일별 그래프" /></div>
      <${ExpenseCard} store=${store} exps=${exps} range=${range} m=${m} rows=${rows} products=${products} out=${v.cur.adOut} reload=${reload} />
      <div className="card"><div className="toolbar"><div className="filters">${[...Object.entries(PL_GROUP).map(([k, g]) => [k, g.l]), ["day", "일별"], ["month", "월별"]].map(([k, l]) => html`<button key=${k} className=${"chip" + (group === k ? " on" : "")} onClick=${() => { setGroup(k); setOpen(null); const t = k === "day" || k === "month"; if (t) { setSort("name"); setAsc(false); } else if (sort === "name") { setSort("profit"); setAsc(false); } }}>${l}</button>`)}</div>
          ${!time && html`<input className="in search" placeholder="상품명 검색" value=${q} onChange=${e => setQ(e.target.value)} />`}</div>
        <div className="scroll"><table className="tbl"><thead><tr>${head("name", time ? "기간" : "상품")}${cols.map(([k, l]) => head(k, l))}</tr></thead><tbody>
          ${list.map(x => { const can = group === "item" || group === "prod", isOpen = can && open === x.key, sub = {}; if (isOpen) x.l.forEach(l => (sub[l.vid] = sub[l.vid] || []).push(l));
            return html`<${React.Fragment} key=${x.key}><tr style=${can ? { cursor: "pointer" } : {}} onClick=${() => can && setOpen(isOpen ? null : x.key)}><td><${PlName} name=${x.name + (can ? (isOpen ? " ▴" : " ▾") : "")} sub=${x.sub} /></td>${cells(x)}</tr>
              ${isOpen && Object.entries(sub).map(([id, l]) => ({ id, o: l[0].o, ...PL.sum(l) })).sort((a, b) => b.net - a.net).map(s => html`<tr key=${s.id} style=${{ background: "#fafbfc" }}><td style=${{ paddingLeft: 24 }}>${s.o.item_name || "옵션"}${group === "item" && html`<div className="muted" style=${{ fontSize: 12 }}>${short(s.o.product_name, 44)}</div>`}</td>${cells(s)}</tr>`)}<//>`; })}
          ${!list.length && html`<tr><td colSpan=${cols.length + 1} className="empty">이 기간에 판매가 없습니다</td></tr>`}</tbody></table></div>
        <p className="muted">순이익 = 판매액 − 내 쿠폰 할인 − 쿠팡 수수료(${Number(m.setting.fee_rate)}% + 부가세) − 도매가 − 배송비 − 부가세(남은 금액의 1/11) − 반품 비용 − 리뷰 비용(공제를 체크했을 때) − 직접 적은 광고비. 반품은 접수한 날에 넣고, 나가기 전에 멈춘 출고중지 완료 건은 뺍니다. 도서산간 추가비와 적지 않은 광고비는 빠져 있습니다. <button className="btn ghost sm" onClick=${setFee}>수수료율 바꾸기</button></p></div></div>`}
  </div>`;
}

// ───────── 직접 적는 비용: 광고비 · 반품 로스 ─────────
const PL_KIND = { ad: "광고비", loss: "반품 로스비용" };
function ExpenseCard({ store, exps, range, m, rows, products, out, reload }) {
  const blank = { kind: "ad", product_name: "", amount: "", memo: "", day_from: range[0], day_to: range[1] };
  const [f, setF] = useState(blank), [id, setId] = useState(null), [busy, setBusy] = useState(false);
  useEffect(() => { if (!id) setF(x => ({ ...x, day_from: range[0], day_to: range[1] })); }, [range[0], range[1]]);
  const names = useMemo(() => { const t = {}; products.forEach(p => t[PL.norm(p.coupang_name)] = 0); rows.forEach(r => { const o = m.opt[r.vendor_item_id]; if (o) { const k = PL.norm(o.product_name); t[k] = (t[k] || 0) + r.gross; } }); return Object.keys(t).sort((a, b) => t[b] - t[a]); }, [m, rows, products]);
  if (!exps) return html`<div className="card"><h3>광고비 · 반품 로스비용</h3><p className="muted">저장할 표가 아직 없습니다. 안내받은 SQL을 Supabase에서 한 번 실행한 뒤 새로고침하세요.</p></div>`;
  const list = exps.filter(e => e.day_to >= range[0] && e.day_from <= range[1]).sort((a, b) => a.day_from < b.day_from ? 1 : -1);
  const set = (k, v) => setF(x => ({ ...x, [k]: v })), bad = !(Number(f.amount) > 0) ? "금액을 넣어 주세요" : f.day_from > f.day_to ? "시작일이 종료일보다 늦습니다" : PL.days(f.day_from, f.day_to).length > 366 ? "기간은 1년 안으로 정해 주세요" : "";
  async function save() {
    if (bad) { alert(bad); return; } setBusy(true);
    const row = { kind: f.kind, day_from: f.day_from, day_to: f.day_to, product_name: f.product_name || null, amount: Number(f.amount), memo: f.memo.trim() || null, updated_at: new Date().toISOString() };
    const { error } = id ? await sb.from("pl_expenses").update(row).match({ id, store_id: store.id }) : await sb.from("pl_expenses").insert({ ...row, store_id: store.id });
    setBusy(false); if (error) { alert("저장하지 못했습니다: " + plErr(error)); return; } setId(null); setF({ ...blank, kind: f.kind }); reload();
  }
  async function del(e) { if (!confirm(`${PL_KIND[e.kind]} ${plWon(e.amount)}을 지울까요?`)) return; const { error } = await sb.from("pl_expenses").delete().match({ id: e.id, store_id: store.id }); if (error) alert(plErr(error)); else { if (id === e.id) { setId(null); setF(blank); } reload(); } }
  const span = e => e.day_from === e.day_to ? plDay(e.day_from) : `${plDay(e.day_from)}~${plDay(e.day_to)}`;
  return html`<div className="card"><h3>광고비 · 반품 로스비용 ${id ? html`<span className="badge b-amber">수정 중</span>` : ""}</h3>
    <div className="row" style=${{ alignItems: "flex-end" }}>
      <div className="field"><label>종류</label><select className="in" value=${f.kind} onChange=${e => set("kind", e.target.value)}>${Object.entries(PL_KIND).map(([k, l]) => html`<option key=${k} value=${k}>${l}</option>`)}</select></div>
      <div className="field"><label>쿠팡 상품</label><select className="in" style=${{ width: 260 }} value=${f.product_name} onChange=${e => set("product_name", e.target.value)}><option value="">전체 상품 공통</option>${names.map(n => html`<option key=${n} value=${n}>${short(n, 60)}</option>`)}</select></div>
      <div className="field"><label>${f.kind === "ad" ? "금액 (부가세 뺀 금액)" : "금액"}</label><input className="in" inputMode="numeric" style=${{ width: 140 }} placeholder="원" value=${f.amount && Number(f.amount).toLocaleString()} onChange=${e => set("amount", e.target.value.replace(/[^\d]/g, "").slice(0, 9))} onKeyDown=${e => e.key === "Enter" && save()} /></div>
      <div className="field"><label>기간</label><div className="row nowrap"><input className="in" type="date" aria-label="비용 시작일" value=${f.day_from} onChange=${e => e.target.value && set("day_from", e.target.value)} />~<input className="in" type="date" aria-label="비용 종료일" value=${f.day_to} onChange=${e => e.target.value && set("day_to", e.target.value)} /></div></div>
      <div className="field"><label>메모</label><input className="in" style=${{ width: 150 }} placeholder="선택" value=${f.memo} onChange=${e => set("memo", e.target.value)} /></div>
      <div className="field"><div className="row"><button className="btn pri" disabled=${busy} onClick=${save}>${id ? "수정 저장" : "추가"}</button>${id && html`<button className="btn ghost" onClick=${() => { setId(null); setF(blank); }}>취소</button>`}</div></div></div>
    <p className="muted">적은 금액은 정한 기간의 날짜에 똑같이 나눠서 순이익에서 뺍니다.${out > 0 ? ` 광고비 중 ${plWon(out)}은 도매가를 모르는 상품이라 아직 순이익에 안 들어갔습니다.` : ""}</p>
    ${list.length > 0 && html`<div className="scroll"><table className="tbl"><thead><tr><th>종류</th><th>기간</th><th>쿠팡 상품</th><th style=${{ textAlign: "right" }}>금액</th><th>메모</th><th></th></tr></thead><tbody>${list.map(e => html`<tr key=${e.id}><td className="nowrap">${PL_KIND[e.kind]}</td><td className="nowrap">${span(e)}</td><td>${e.product_name ? short(e.product_name, 60) : "전체 상품 공통"}</td><td style=${{ textAlign: "right", whiteSpace: "nowrap" }}>${plWon(e.amount)}</td><td className="muted">${e.memo || ""}</td>
      <td className="nowrap"><button className="btn sm" onClick=${() => { setId(e.id); setF({ kind: e.kind, product_name: e.product_name || "", amount: String(e.amount), memo: e.memo || "", day_from: e.day_from, day_to: e.day_to }); }}>수정</button> <button className="btn sm ghost" onClick=${() => del(e)}>삭제</button></td></tr>`)}</tbody></table></div>`}</div>`;
}

// ───────── 리뷰 비용 ─────────
// 달 전체. 이번 달은 어제까지로 잡는다(남은 날에 나눠져 이번 달 합계에서 빠지지 않게).
function plMonth(ym) {
  const today = PL.ymd(new Date()), first = ym + "-01", [y, mo] = ym.split("-").map(Number), end = PL.ymd(new Date(y, mo, 0, 12)), y1 = PL.add(today, -1);
  return [first, end < today ? end : y1 >= first ? y1 : first];
}
const plMonths = () => { const d = new Date(); return Array.from({ length: 12 }, (_, i) => PL.ymd(new Date(d.getFullYear(), d.getMonth() - i, 1, 12)).slice(0, 7)); };
const plMonthName = ym => `${ym.slice(0, 4)}년 ${+ym.slice(5)}월`;
function ReviewPage({ store, products }) {
  const today = PL.ymd(new Date()), [preset, setPreset] = useState("month"), [range, setRange] = useState(plRange("month"));
  // 산 금액을 최근 판매가로 미리 채우려고 60일 전 판매부터 읽는다
  const from = range[0] < PL.add(today, -60) ? range[0] : PL.add(today, -60), { model: m, rows, revs, err, reload } = usePl(store, products, from, range[1] > today ? range[1] : today, true);
  const blank = { product: "", vid: "", month: today.slice(0, 7), day_from: plMonth(today.slice(0, 7))[0], day_to: plMonth(today.slice(0, 7))[1], qty: "", price: "", commission: "", goods_sent: false, memo: "" }, [f, setF] = useState(blank), [id, setId] = useState(null), [busy, setBusy] = useState(false);
  const set = (k, x) => setF(p => ({ ...p, [k]: x })), num = x => String(x).replace(/[^\d]/g, "").slice(0, 8), show = x => x === "" ? "" : Number(x).toLocaleString();
  const S = useMemo(() => {
    if (!m || !rows) return null;
    const by = {}, last = {}; rows.forEach(r => { if (r.channel !== "mp") return; const o = m.opt[r.vendor_item_id]; if (!o) return; const k = PL.norm(o.product_name), g = by[k] = by[k] || { name: k, qty: 0, opts: {} }; g.qty += r.qty; const x = g.opts[r.vendor_item_id] = g.opts[r.vendor_item_id] || { vid: r.vendor_item_id, name: o.item_name || "옵션", qty: 0 }; x.qty += r.qty; if (!last[r.vendor_item_id] || last[r.vendor_item_id].day <= r.day) last[r.vendor_item_id] = { day: r.day, price: Math.round((r.gross - r.coupon) / r.qty) }; });
    return { list: Object.values(by).sort((a, b) => b.qty - a.qty), by, last };
  }, [m, rows]);
  const rowsOf = useMemo(() => !m || !revs ? [] : revs.filter(e => e.day_to >= range[0] && e.day_from <= range[1]).map(e => { const l = m.review(e).filter(x => x.channel === "rev"), t = PL.sum(l); const inside = rows ? rows.filter(r => r.channel === "mp" && r.vendor_item_id === e.vendor_item_id && r.day >= e.day_from && r.day <= e.day_to).reduce((a, r) => a + r.qty, 0) : 0;
    return { e, o: l[0].o, t, known: l.every(x => x.known), sold: inside, cut: PL.sum(l.filter(x => x.day >= range[0] && x.day <= range[1])) }; }).sort((a, b) => a.e.day_from < b.e.day_from ? 1 : a.e.day_from > b.e.day_from ? -1 : b.e.id - a.e.id), [m, rows, revs, range]);
  if (err) return html`<div className="card warn">${err}</div>`; if (!S) return html`<div className="card empty">불러오는 중…</div>`;
  if (!revs) return html`<div className="card warn">리뷰 비용을 저장할 표가 아직 없습니다. 안내받은 SQL을 Supabase에서 한 번 실행한 뒤 새로고침하세요.</div>`;
  const opts = f.product && S.by[f.product] ? Object.values(S.by[f.product].opts).sort((a, b) => b.qty - a.qty) : [];
  const pickOpt = vid => setF(p => ({ ...p, vid: String(vid), price: S.last[vid] ? String(S.last[vid].price) : p.price }));
  const pickProd = k => { const l = k ? Object.values(S.by[k].opts).sort((a, b) => b.qty - a.qty) : []; setF(p => ({ ...p, product: k, vid: l[0] ? String(l[0].vid) : "", price: l[0] ? String(S.last[l[0].vid].price) : "" })); };
  const bad = !f.vid ? "상품과 옵션을 골라 주세요" : !(Number(f.qty) > 0) ? "건수를 넣어 주세요" : !(Number(f.price) > 0) ? "1건 구매 금액을 넣어 주세요" : f.commission === "" ? "1건 리뷰 수수료를 넣어 주세요 (없으면 0)" : f.day_from > f.day_to ? "시작일이 종료일보다 늦습니다" : PL.days(f.day_from, f.day_to).length > 366 ? "기간은 1년 안으로 정해 주세요" : "";
  const pv = bad ? null : PL.sum(m.review({ vendor_item_id: Number(f.vid), day_from: f.day_from, day_to: f.day_to, qty: Number(f.qty), price: Number(f.price), commission: Number(f.commission), goods_sent: f.goods_sent }).filter(x => x.channel === "rev"));
  async function save() {
    if (bad) { alert(bad); return; } setBusy(true);
    const row = { vendor_item_id: Number(f.vid), day_from: f.day_from, day_to: f.day_to, qty: Number(f.qty), price: Number(f.price), commission: Number(f.commission), goods_sent: f.goods_sent, memo: f.memo.trim() || null, updated_at: new Date().toISOString() };
    const { error } = id ? await sb.from("pl_reviews").update(row).match({ id, store_id: store.id }) : await sb.from("pl_reviews").insert({ ...row, store_id: store.id });
    setBusy(false); if (error) { alert("저장하지 못했습니다: " + plErr(error)); return; }
    if (f.day_from < range[0] || f.day_to > range[1]) { setPreset(""); setRange([f.day_from < range[0] ? f.day_from : range[0], f.day_to > range[1] ? f.day_to : range[1]]); }
    setId(null); setF(p => ({ ...p, qty: "", memo: "" })); reload();
  }
  async function del(e) { if (!confirm(`리뷰 작업 ${e.qty}건 기록을 지울까요?`)) return; const { error } = await sb.from("pl_reviews").delete().match({ id: e.id, store_id: store.id }); if (error) alert(plErr(error)); else { if (id === e.id) { setId(null); setF(blank); } reload(); } }
  function editRow(e, o) { setId(e.id); const k = PL.norm(o.product_name); setF({ product: S.by[k] ? k : "", vid: String(e.vendor_item_id), day_from: e.day_from, day_to: e.day_to, qty: String(e.qty), price: String(e.price), commission: String(e.commission), goods_sent: e.goods_sent, memo: e.memo || "", month: e.day_from.endsWith("-01") && plMonths().includes(e.day_from.slice(0, 7)) && plMonth(e.day_from.slice(0, 7))[1] === e.day_to ? e.day_from.slice(0, 7) : "" }); window.scrollTo({ top: 0 }); }
  const T = PL.sum(rowsOf.map(x => x.cut)), R = { textAlign: "right", whiteSpace: "nowrap" }, span = e => e.day_from.endsWith("-01") && e.day_from.slice(0, 7) === e.day_to.slice(0, 7) && e.day_to >= plMonth(e.day_from.slice(0, 7))[1] ? plMonthName(e.day_from.slice(0, 7)) : e.day_from === e.day_to ? plDay(e.day_from) : `${plDay(e.day_from)}~${plDay(e.day_to)}`;
  const money = (k, l, ph) => html`<div className="field"><label>${l}</label><input className="in" inputMode="numeric" style=${{ width: 130 }} placeholder=${ph} value=${show(f[k])} onChange=${e => set(k, num(e.target.value))} /></div>`;
  return html`<div>
    <div className="card"><h3>리뷰 작업 ${id ? html`<span className="badge b-amber">수정 중</span>` : "추가"}</h3>
      <div className="row" style=${{ alignItems: "flex-end" }}>
        <div className="field"><label>쿠팡 상품</label><select className="in" style=${{ width: 300 }} value=${f.product} onChange=${e => pickProd(e.target.value)}><option value="">상품을 고르세요</option>${S.list.map(g => html`<option key=${g.name} value=${g.name}>${short(g.name, 60)}</option>`)}</select></div>
        <div className="field"><label>옵션</label><select className="in" style=${{ width: 160 }} value=${f.vid} disabled=${!opts.length} onChange=${e => pickOpt(e.target.value)}>${opts.map(o => html`<option key=${o.vid} value=${o.vid}>${o.name}</option>`)}</select></div>
        <div className="field"><label>언제</label><div className="row nowrap"><select className="in" value=${f.month} onChange=${e => { const x = e.target.value; if (!x) set("month", ""); else { const [a, b] = plMonth(x); setF(p => ({ ...p, month: x, day_from: a, day_to: b })); } }}>${plMonths().map(x => html`<option key=${x} value=${x}>${plMonthName(x)}</option>`)}<option value="">기간 직접 정하기</option></select>
          ${!f.month && html`<input className="in" type="date" aria-label="시작일" value=${f.day_from} onChange=${e => e.target.value && set("day_from", e.target.value)} />~<input className="in" type="date" aria-label="종료일" value=${f.day_to} onChange=${e => e.target.value && set("day_to", e.target.value)} />`}</div></div></div>
      <div className="row" style=${{ alignItems: "flex-end" }}>
        <div className="field"><label>총 건수</label><input className="in" inputMode="numeric" style=${{ width: 80 }} placeholder="건" value=${show(f.qty)} onChange=${e => set("qty", num(e.target.value).slice(0, 5))} /></div>
        ${money("price", "1건 구매 금액", "쿠폰 뺀 금액")}${money("commission", "1건 리뷰 수수료", "없으면 0")}
        <div className="field"><label>메모</label><input className="in" style=${{ width: 150 }} placeholder="선택" value=${f.memo} onChange=${e => set("memo", e.target.value)} /></div>
        <label className="field row" style=${{ cursor: "pointer", flexDirection: "row", alignItems: "center", paddingBottom: 8 }}><input type="checkbox" checked=${f.goods_sent} onChange=${e => set("goods_sent", e.target.checked)} /> 실제 상품도 보냄 (도매가 포함)</label>
        <div className="field"><div className="row"><button className="btn pri" disabled=${busy} onClick=${save}>${id ? "수정 저장" : "추가"}</button>${id && html`<button className="btn ghost" onClick=${() => { setId(null); setF(blank); }}>취소</button>`}</div></div></div>
      ${pv && html`<div>지출 <b>${plWon(pv.rev)}</b> <span className="muted">= 쿠팡 수수료 ${plWon(pv.rfee)} + 배송비 ${plWon(pv.rship2)} + 리뷰 수수료 ${plWon(pv.rcom)} + 부가세 ${plWon(pv.rvat)}${pv.rgoods ? ` + 도매가 ${plWon(pv.rgoods)}` : ""}${pv.revOut > 0 ? " · 이 상품은 도매가·배송비가 없어 배송비가 빠졌습니다. 상품 목록에서 먼저 넣어 주세요." : ""}</span></div>`}
      <p className="muted">산 금액은 그대로 돌려주므로 매출에서 빼고, 쿠팡 수수료·배송비·리뷰 수수료·부가세만 지출로 잡습니다. 부가세는 매출로 신고되는 금액에서 쿠팡 수수료와 배송비를 뺀 금액의 1/11입니다. 손익 분석에서 <b>리뷰 작업 공제</b>를 체크하면 반영됩니다. 날짜는 몰라도 됩니다. 그 달에 한 건수를 합쳐서 한 번만 적으세요.</p></div>
    <div className="row" style=${{ marginBottom: 14 }}><${Period} keys=${["month", "prev", "30", "60"]} preset=${preset} range=${range} onChange=${(k, r) => { setPreset(k); setRange(r); }} /></div>
    <div className="kpis">${[[T.rq.toLocaleString() + "건", "리뷰 작업"], [plWon(T.revNet), "매출에서 뺄 금액 (돌려준 구매 금액)"], [plWon(T.rev), "지출 합계", "red"], [T.rq ? plWon(T.rev / T.rq) : "-", "1건당 지출"]].map(([n, l, c]) => html`<div key=${l} className=${"kpi " + (c || "")} style=${{ cursor: "default" }}><div className="n" style=${{ fontSize: 22 }}>${n}</div><div className="l">${l}</div></div>`)}</div>
    <div className="card"><div className="scroll"><table className="tbl"><thead><tr><th>언제</th><th>상품</th><th style=${R}>건수</th><th style=${R}>1건 구매 금액</th><th style=${R}>쿠팡 수수료</th><th style=${R}>배송비</th><th style=${R}>리뷰 수수료</th><th style=${R}>부가세</th><th style=${R}>도매가</th><th style=${R}>지출 합계</th><th>메모</th><th></th></tr></thead><tbody>
      ${rowsOf.map(({ e, o, t, known, sold }) => html`<tr key=${e.id}><td className="nowrap">${span(e)}</td><td><${PlName} name=${o.product_name} sub=${o.item_name} />${e.day_from >= from && sold < e.qty && html`<span className="badge b-amber" title="판매 자료는 3시간마다 갱신됩니다">이 기간 판매 기록 ${sold}개뿐</span>`}${!known && html` <span className="badge b-red">도매가 필요</span>`}</td><td style=${R}>${e.qty.toLocaleString()}</td><td style=${R}>${plWon(e.price)}</td><td style=${R}>${plWon(t.rfee)}</td><td style=${R}>${known ? plWon(t.rship2) : "-"}</td><td style=${R}>${plWon(t.rcom)}</td><td style=${R}>${known ? plWon(t.rvat) : "-"}</td><td style=${R}>${e.goods_sent ? plWon(t.rgoods) : "-"}</td><td style=${R}><b>${plWon(t.rev)}</b></td><td className="muted">${e.memo || ""}</td>
        <td className="nowrap"><button className="btn sm" onClick=${() => editRow(e, o)}>수정</button> <button className="btn sm ghost" onClick=${() => del(e)}>삭제</button></td></tr>`)}
      ${!rowsOf.length && html`<tr><td colSpan="12" className="empty">이 기간에 적은 리뷰 작업이 없습니다</td></tr>`}</tbody></table></div></div></div>`;
}

// ───────── 판매 추이 ─────────
const PL_TREND = { down: ["하락", "b-red", 0], maybe: ["하락 의심", "b-amber", 1], flat: ["비슷", "b-gray", 3], up: ["상승", "b-green", 4], few: ["판매 적음", "b-gray", 5] };
// 판매가 바뀐 까닭의 단서: 셀러보드가 아는 것만 말한다
function plClues(lines, days, all, group) {
  const h = Math.floor(days.length / 2), A = new Set(days.slice(0, h)), B = new Set(days.slice(-h)), out = [], opt = {};
  lines.forEach(l => { const o = opt[l.vid] = opt[l.vid] || { o: l.o, a: { q: 0, g: 0, c: 0 }, b: { q: 0, g: 0, c: 0 } }, t = A.has(l.day) ? o.a : B.has(l.day) ? o.b : null; if (t) { t.q += l.qty; t.g += l.gross; t.c += l.coupon; } });
  const both = Object.values(opt).filter(o => o.a.q >= 3 && o.b.q >= 3).sort((x, y) => y.a.q - x.a.q).slice(0, 3);
  both.forEach(o => { const p1 = o.a.g / o.a.q, p2 = o.b.g / o.b.q, c1 = o.a.c / o.a.q, c2 = o.b.c / o.b.q, n = o.o.item_name || "옵션";
    if (Math.abs(p2 / p1 - 1) >= 0.02) out.push(`${n} 평균 판매가 ${plWon(p1)} → ${plWon(p2)} (${p2 > p1 ? "오름" : "내림"})`);
    if (Math.abs(c2 - c1) >= 300) out.push(`${n} 1개당 내 쿠폰 할인 ${plWon(c1)} → ${plWon(c2)} (${c2 > c1 ? "늘어남" : "줄어듦"})`); });
  const sold = new Set(lines.map(l => l.day)); let z = 0; for (let i = days.length - 1; i >= 0 && !sold.has(days[i]); i--) z++;
  if (z >= 3) out.push(`최근 ${z}일 동안 판매가 없습니다. 품절이나 판매중지인지 확인해 보세요.`);
  // 같은 도매 상품을 파는 내 다른 쿠팡 상품으로 판매가 옮겨 갔는지
  const me = lines[0].o, my = PL.norm(me.product_name), P = {};
  if (me.key) all.forEach(l => { const k = PL.norm(l.o.product_name); if (l.o.key !== me.key || (group !== "item" && k === my)) return; const t = P[k] = P[k] || { a: 0, b: 0 }; if (A.has(l.day)) t.a += l.qty; else if (B.has(l.day)) t.b += l.qty; });
  Object.entries(P).filter(([, t]) => Math.abs(t.b - t.a) >= 5).sort((x, y) => Math.abs(y[1].b - y[1].a) - Math.abs(x[1].b - x[1].a)).slice(0, 3).forEach(([k, t]) => out.push(`${group === "item" ? "쿠팡 상품" : "같은 제품을 파는 내 다른 상품"} '${short(k, 34)}' ${t.a}개 → ${t.b}개`));
  return out;
}
function TrendPage({ store, products }) {
  const [preset, setPreset] = useState("14"), [range, setRange] = useState(plRange("14")), [group, setGroup] = useState("prod"), [metric, setMetric] = useState("qty"), [only, setOnly] = useState("ALL"), [open, setOpen] = useState(null), [q, setQ] = useState("");
  const { model: m, rows, err } = usePl(store, products, range[0], range[1]);
  const v = useMemo(() => {
    if (!m || !rows) return null;
    const days = PL.days(range[0], range[1]), at = Object.fromEntries(days.map((d, i) => [d, i])), g = PL_GROUP[group], G = {}, all = rows.map(m.calc);
    all.forEach(x => { const k = g.key(x.o), t = G[k] = G[k] || { key: k, name: g.name(x.o), sub: g.sub(x.o), l: [], qty: days.map(() => 0), net: days.map(() => 0) }; t.l.push(x); t.qty[at[x.day]] += x.qty; t.net[at[x.day]] += x.net; });
    const tot = { qty: days.map(() => 0), net: days.map(() => 0) }; all.forEach(x => { tot.qty[at[x.day]] += x.qty; tot.net[at[x.day]] += x.net; });
    const list = Object.values(G).map(t => ({ ...t, t: PL.trend(t.qty), sales: t.net.reduce((a, b) => a + b, 0) })).sort((a, b) => PL_TREND[a.t.k][2] - PL_TREND[b.t.k][2] || b.sales - a.sales);
    return { days, tot, list, all, t: PL.trend(tot.qty) };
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
              ${(() => { const c = plClues(x.l, v.days, v.all, group); return html`<div style=${{ marginTop: 8 }}><b>같은 기간에 달라진 점</b>${c.length ? html`<ul style=${{ margin: "4px 0", paddingLeft: 18 }}>${c.map((s, i) => html`<li key=${i}>${s}</li>`)}</ul>` : html`<div className="muted">가격·쿠폰은 그대로입니다. 노출 순위, 경쟁 상품, 후기 쪽을 Wing에서 확인해 보세요.</div>`}</div>`; })()}</td></tr>`}<//>`; })}
          ${!list.length && html`<tr><td colSpan="6" className="empty">조건에 맞는 상품이 없습니다</td></tr>`}</tbody></table></div></div></div>`}
  </div>`;
}

// ───────── 상품 목록에 붙는 도매가 ─────────
const PL_ALL = "2000-01-01";      // '처음부터'
const plFrom = d => d === PL_ALL ? "처음부터" : `${+d.slice(5, 7)}/${+d.slice(8)}부터`;
// 상품 목록 화면용: 도매 상품별 현재 도매가, 옵션 수량, 상품 목록에 없는 판매 상품
function usePlCost(store, products) {
  const [range] = useState([PL.add(PL.ymd(new Date()), -60), PL.ymd(new Date())]), { model: m, rows, err, reload } = usePl(store, products, range[0], range[1]);
  const v = useMemo(() => {
    if (!m || !rows) return null;
    const net = {}, opts = {}, U = {}; rows.forEach(r => net[r.vendor_item_id] = (net[r.vendor_item_id] || 0) + r.gross - r.coupon);
    Object.values(m.opt).forEach(o => { const k = PL.norm(o.product_name), n = net[o.vendor_item_id] || 0; (opts[k] = opts[k] || []).push(o); if (!o.prod && n > 0) { U[k] = U[k] || { name: k, net: 0 }; U[k].net += n; } });
    // 같은 상품 안에서 용량이 다른 옵션('1개 40회분')은 도매 상품 수를 사람이 확인
    Object.values(opts).forEach(l => { const cnt = {}; l.forEach(o => { const c = PL.content(o.item_name).replace(/\D/g, ""); if (c) cnt[c] = (cnt[c] || 0) + 1; }); const main = (Object.entries(cnt).sort((a, b) => b[1] - a[1])[0] || [""])[0];
      l.forEach(o => { const c = PL.content(o.item_name).replace(/\D/g, ""); o.odd = !o.units && !!c && c !== main && !!net[o.vendor_item_id]; }); });
    const today = PL.ymd(new Date());
    return { net, opts, un: Object.values(U).sort((a, b) => b.net - a.net), costOf: p => p.supplier === "skip" ? null : m.costOf(PL.itemKey(p), today), hist: p => m.costs[PL.itemKey(p)] || [], salesOf: p => (opts[PL.norm(p.coupang_name)] || []).reduce((t, o) => t + (net[o.vendor_item_id] || 0), 0) };
  }, [m, rows]);
  return { v, err, reload };
}
function OptionUnits({ store, list, net, reload }) {
  async function set(o, n) { if (!(n >= 1 && n <= 1000)) return; const { error } = await sb.from("pl_options").update({ units: n }).match({ store_id: store.id, vendor_item_id: o.vendor_item_id }); if (error) alert(plErr(error)); else reload(); }
  return html`<div><div className="muted" style=${{ marginBottom: 6 }}>옵션 하나에 도매 상품이 몇 개 들어가는지입니다. 옵션 이름의 '○개'로 읽었고, 다르면 고쳐 주세요.</div>
    ${list.slice().sort((a, b) => (b.odd ? 1 : 0) - (a.odd ? 1 : 0) || (net[b.vendor_item_id] || 0) - (net[a.vendor_item_id] || 0)).map(o => html`<div key=${o.vendor_item_id + "-" + o.n} className="row" style=${{ padding: "4px 0" }}>
      <input className="in" style=${{ width: 64, padding: "3px 8px" }} type="number" min="1" aria-label="도매 상품 수" defaultValue=${o.n} onBlur=${e => { const n = Number(e.target.value); if (n !== o.n) set(o, n); }} />개 <b>${o.item_name || "옵션 이름 없음"}</b>
      ${o.odd && html`<span className="badge b-amber">용량이 다름, 확인</span><button className="btn sm" onClick=${() => set(o, o.n)}>${o.n}개 맞음</button>`}</div>`)}</div>`;
}
// 상품 입력 칸 안의 도매가. 같은 도매처·상품코드를 쓰는 상품은 가격을 함께 쓴다.
function useCostFields(storeId, f) {
  const blank = { unit_cost: "", ship_fee: "", rg_fee: "" }, [c, setC] = useState(blank), [hist, setHist] = useState([]), [from, setFrom] = useState("today"), [day, setDay] = useState(PL.ymd(new Date())), [off, setOff] = useState(false), [ready, setReady] = useState(""), touched = React.useRef(false);
  const key = f.supplier !== "skip" && String(f.code || "").trim() ? PL.itemKey({ supplier: f.supplier, code: String(f.code).trim(), order_name: f.order_name, coupang_name: f.coupang_name }) : "";
  const pick = h => { const t = PL.ymd(new Date()); let r = h[0] || null; h.forEach(x => { if (x.valid_from <= t) r = x; }); return r; };
  async function load(k) { const { data, error } = await sb.from("pl_costs").select("*").eq("store_id", storeId).eq("item_key", k).order("valid_from"); if (error) throw error; return data; }
  useEffect(() => { let on = true; if (!key) { setHist([]); setReady(""); return; }
    const t = setTimeout(() => load(key).then(d => { if (!on) return; const cur = pick(d); setHist(d); setReady(key);
      if (cur && !touched.current) setC({ unit_cost: String(cur.unit_cost), ship_fee: String(cur.ship_fee), rg_fee: cur.rg_fee == null ? "" : String(cur.rg_fee) }); else if (!cur && !touched.current && !key.endsWith("|" + PL.norm(f.order_name))) setC(blank); }).catch(() => on && setOff(true)), 250);
    return () => { on = false; clearTimeout(t); }; }, [key, storeId]);
  const cur = pick(hist), num = v => v === "" ? null : Number(v);
  const changed = !cur || num(c.unit_cost) !== cur.unit_cost || num(c.ship_fee) !== cur.ship_fee || num(c.rg_fee) !== cur.rg_fee;
  async function save() {   // 문제가 있으면 안내 글을 돌려준다
    if (off || !key || (c.unit_cost === "" && c.ship_fee === "" && c.rg_fee === "")) return "";
    const h = ready === key ? hist : await load(key), now = pick(h);
    if (now && num(c.unit_cost) === now.unit_cost && num(c.ship_fee) === now.ship_fee && num(c.rg_fee) === now.rg_fee) return "";
    const start = !now ? PL_ALL : from === "today" ? PL.ymd(new Date()) : from === "same" ? now.valid_from : day;
    const { error } = await sb.from("pl_costs").upsert({ store_id: storeId, item_key: key, valid_from: start, unit_cost: Number(c.unit_cost), ship_fee: Number(c.ship_fee), rg_fee: num(c.rg_fee), source: "직접 입력", updated_at: new Date().toISOString() }, { onConflict: "store_id,item_key,valid_from" });
    return error ? "도매가를 저장하지 못했습니다: " + plErr(error) : "";
  }
  const bad = !off && key && (c.unit_cost === "") !== (c.ship_fee === "") ? "도매가와 배송비를 둘 다 넣어 주세요 (배송비가 없으면 0)" : !off && c.rg_fee !== "" && c.unit_cost === "" ? "도매가와 배송비를 넣어 주세요" : "";
  async function del(x) { if (!confirm(`${plFrom(x.valid_from)} 적용한 도매가 ${plWon(x.unit_cost)}을 지울까요?`)) return; const { error } = await sb.from("pl_costs").delete().match({ id: x.id, store_id: storeId }); if (error) { alert(plErr(error)); return; } touched.current = false; const d = await load(key), n = pick(d); setHist(d); setC(n ? { unit_cost: String(n.unit_cost), ship_fee: String(n.ship_fee), rg_fee: n.rg_fee == null ? "" : String(n.rg_fee) } : blank); }
  const inp = (k, l, ph) => html`<div className="field"><label>${l}</label><input className="in" inputMode="numeric" placeholder=${ph || ""} style=${{ width: 130 }} value=${c[k]} onChange=${e => { touched.current = true; setC({ ...c, [k]: e.target.value.replace(/[^\d]/g, "").slice(0, 8) }); }} /></div>`;
  const ui = off || f.supplier === "skip" ? "" : html`<${React.Fragment}>${inp("unit_cost", "1개 도매가 (원)", "부가세 포함")}${inp("ship_fee", "주문 1건 배송비 (원)", "없으면 0")}${inp("rg_fee", "그로스 1개당 비용", "선택")}
    ${cur && changed && html`<div className="field"><label>바뀐 가격 적용</label><div className="row nowrap"><select className="in" value=${from} onChange=${e => setFrom(e.target.value)}><option value="today">오늘부터</option><option value="day">날짜 지정</option><option value="same">지금 가격을 고침 (지난 판매도)</option></select>${from === "day" && html`<input className="in" type="date" value=${day} onChange=${e => e.target.value && setDay(e.target.value)} />`}</div></div>`}
    ${hist.length > 1 && html`<div className="field"><label>가격 기록</label><div>${hist.map(x => html`<div key=${x.id} className="muted nowrap">${plFrom(x.valid_from)} ${plWon(x.unit_cost)} · 배송 ${plWon(x.ship_fee)} <button type="button" className="btn ghost sm" style=${{ padding: "0 5px" }} aria-label="가격 기록 지우기" onClick=${() => del(x)}>×</button></div>`)}</div></div>`}<//>`;
  return { ui, save, bad };
}
