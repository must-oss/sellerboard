// 할인쿠폰 화면: 즉시할인쿠폰 · 다운로드쿠폰(자동 재등록)
// index.html 의 html / sb / React 를 그리는 시점에 쓴다. 버튼을 누르면 대기열에 쌓이고 PC 프로그램(coupons.py)이 쿠팡에 전달한다.
const won = n => Number(n || 0).toLocaleString("ko-KR") + "원";
const localInput = d => new Date(d.getTime() - d.getTimezoneOffset() * 60e3).toISOString().slice(0, 16);
const cpnTomorrow = () => { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(0, 0, 0, 0); return d; };
const daysLeft = ts => (new Date(ts) - Date.now()) / 86400e3;
const cpnErr = e => /cs_coupon|cs_options/.test(e.message || "") && /find the table|does not exist/.test(e.message || "")
  ? "쿠폰 저장 표가 아직 없습니다. 안내받은 SQL을 Supabase에서 한 번 실행한 뒤 새로고침하세요." : e.message;
// 할인 내용을 글로: 쿠팡이 금액을 알려주지 않는 쿠폰은 -1 로 온다
function instantText(c) {
  if (c.discount == null || Number(c.discount) < 0) return "쿠팡이 금액을 알려주지 않음";
  if (c.discount_type === "RATE") return `${Number(c.discount)}%${Number(c.max_discount) > 0 ? ` (최대 ${won(c.max_discount)})` : ""}`;
  return won(c.discount) + (c.discount_type === "FIXED_WITH_QUANTITY" ? " (수량마다)" : "");
}
const policyText = p => `${won(p.min)} 이상 구매 시 ${p.type === "RATE" ? `${p.discount}% (최대 ${won(p.max)})` : won(p.discount)} 할인`;
// 쿠폰 이름 속 금액("건기식 2000원")과 실제 할인액이 다르면 알려준다 ("N원 이상"은 조건이라 뺀다)
function nameMismatch(c) {
  if (c.discount_type !== "PRICE" || !(Number(c.discount) > 0)) return false;
  const m = (c.name || "").replace(/,/g, "").match(/(\d{3,})\s*원(?!\s*이상)/);
  return !!m && Number(m[1]) !== Number(c.discount);
}

async function couponLoad(storeId) {
  const q = (t, order, asc) => sb.from(t).select("*").eq("store_id", storeId).order(order, { ascending: asc }).limit(1000);
  const [o, c, p, j] = await Promise.all([q("cs_options", "product_name", true), q("cs_coupons", "end_at", true), q("cs_coupon_plans", "id", false),
    sb.from("cs_coupon_jobs").select("*").eq("store_id", storeId).order("id", { ascending: false }).limit(15)]);
  const bad = [o, c, p, j].find(x => x.error); if (bad) throw bad.error;
  const byId = {}; o.data.forEach(x => byId[x.vendor_item_id] = x);
  return { options: o.data, byId, coupons: c.data, plans: p.data, jobs: j.data };
}
const couponSignal = storeId => sb.channel("cs-actions-" + storeId).send({ type: "broadcast", event: "coupon", payload: {} }).catch(() => {});
async function couponJob(storeId, kind, payload) {
  const { error } = await sb.from("cs_coupon_jobs").insert({ store_id: storeId, kind, payload: payload || {} });
  if (error) { alert(cpnErr(error)); return false; }
  couponSignal(storeId); return true;
}

// ───────── 상품 고르기 ─────────
function OptionPicker({ d, value, onChange, used, max }) {
  const [q, setQ] = useState(""), [openOnly, setOpenOnly] = useState(false);
  const sel = useMemo(() => new Set(value), [value]);
  const groups = useMemo(() => {
    const m = new Map(); d.options.forEach(o => { const k = o.seller_product_id; if (!m.has(k)) m.set(k, { name: o.product_name || "", items: [] }); m.get(k).items.push(o); });
    return [...m.entries()];
  }, [d.options]);
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = groups.map(([k, g]) => [k, g, g.items.filter(o => (!openOnly || sel.has(o.vendor_item_id)) && words.every(w => `${g.name} ${o.item_name} ${o.vendor_item_id}`.toLowerCase().includes(w)))]).filter(x => x[2].length);
  const put = (ids, on) => { const s = new Set(value); ids.forEach(i => on ? s.add(i) : s.delete(i)); onChange([...s]); };
  if (!d.options.length) return html`<div className="muted">상품 목록이 아직 없습니다. 위의 '쿠팡에서 새로 가져오기'를 누르세요.</div>`;
  return html`<div>
    <div className="row" style=${{ marginBottom: 6 }}><input className="in search" placeholder="상품명·옵션ID 찾기" value=${q} onChange=${e => setQ(e.target.value)} />
      <label className="row muted"><input type="checkbox" checked=${openOnly} onChange=${e => setOpenOnly(e.target.checked)} />고른 것만</label>
      <span className=${max && value.length > max ? "err" : "muted"} style=${{ margin: 0 }}><b>${value.length}</b>개 선택${max ? ` (최대 ${max}개)` : ""}</span>
      ${value.length > 0 && html`<button className="btn ghost sm" onClick=${() => onChange([])}>모두 해제</button>`}</div>
    <div style=${{ maxHeight: 300, overflow: "auto", border: "1px solid var(--line)", borderRadius: 10, padding: "4px 12px" }}>
      ${shown.map(([k, g, items]) => { const all = items.every(o => sel.has(o.vendor_item_id)); return html`<div key=${k} style=${{ padding: "7px 0", borderBottom: "1px solid var(--line2)" }}>
        <label className="row nowrap" style=${{ cursor: "pointer", whiteSpace: "normal" }}><input type="checkbox" checked=${all} onChange=${() => put(items.map(o => o.vendor_item_id), !all)} /><b style=${{ fontSize: 13 }}>${g.name}</b></label>
        <div style=${{ paddingLeft: 22, display: "flex", flexWrap: "wrap", gap: "2px 16px" }}>${items.map(o => html`<label key=${o.vendor_item_id} className="row" style=${{ gap: 5, cursor: "pointer", fontSize: 13 }}>
          <input type="checkbox" checked=${sel.has(o.vendor_item_id)} onChange=${() => put([o.vendor_item_id], !sel.has(o.vendor_item_id))} />${o.item_name} <span className="muted">${won(o.sale_price)}</span>
          ${used && used[o.vendor_item_id] && html`<span className="badge b-gray" title=${used[o.vendor_item_id]}>다른 쿠폰 적용 중</span>`}</label>`)}</div></div>`; })}
      ${!shown.length && html`<div className="muted" style=${{ padding: 14 }}>찾는 상품이 없습니다.</div>`}</div></div>`;
}
const minPrice = (d, ids) => { const p = ids.map(i => d.byId[i] && d.byId[i].sale_price).filter(Boolean); return p.length ? Math.min(...p) : null; };

// ───────── 공통 틀: 불러오기 · 진행 중 작업 표시 ─────────
const JOB_LABEL = { create_instant: "즉시할인쿠폰 만들기", add_items: "상품 추가", expire_instant: "쿠폰 중단", stop_plan: "다운로드쿠폰 중단", cancel_next: "다음 쿠폰 취소", sync: "쿠팡에서 가져오기" };
const JOB_ST = { queued: ["대기 중", "b-amber"], sending: ["쿠팡에 전달 중", "b-blue"], sent: ["완료", "b-green"], failed: ["실패", "b-red"] };
function CouponPage({ store, kind, onChanged }) {
  const [d, setD] = useState(null), [err, setErr] = useState("");
  const load = useCallback(async () => { try { setD(await couponLoad(store.id)); setErr(""); } catch (e) { setErr(cpnErr(e)); } }, [store.id]);
  useEffect(() => { load(); }, [load]);
  const active = d && (d.jobs.some(j => j.status === "queued" || j.status === "sending") || d.plans.some(p => p.state === "new" || p.state === "import" || p.busy));
  useEffect(() => { const t = setInterval(load, active ? 4000 : 30000); return () => clearInterval(t); }, [active, load]);
  useEffect(() => { onChanged && d && onChanged(); }, [d && d.plans.filter(p => p.state === "error").length]);
  if (err) return html`<div className="card warn"><b>쿠폰을 불러오지 못했습니다</b><div>${err}</div><button className="btn sm" style=${{ marginTop: 8 }} onClick=${load}>다시 불러오기</button></div>`;
  if (!d) return html`<div className="muted">불러오는 중…</div>`;
  const run = async (k, p) => { const ok = await couponJob(store.id, k, p); if (ok) load(); return ok; };
  const mine = d.jobs.filter(j => (kind === "instant" ? ["create_instant", "add_items", "expire_instant", "sync"] : ["stop_plan", "cancel_next", "sync"]).includes(j.kind));
  const syncing = d.jobs.some(j => j.kind === "sync" && (j.status === "queued" || j.status === "sending"));
  const last = d.options.reduce((m, o) => o.updated_at > m ? o.updated_at : m, "");
  const late = d.jobs.some(j => j.status === "queued" && Date.now() - new Date(j.requested_at) > 90e3);
  const Body = kind === "instant" ? InstantCoupons : DownloadCoupons;
  return html`<div>
    <div className="row" style=${{ marginBottom: 12 }}><span className="muted">${last ? `상품·쿠폰 현황: ${fmt(last)} 기준 (3시간마다 자동)` : "아직 쿠팡에서 가져온 상품이 없습니다"}</span><span className="sp"></span>
      <button className="btn" disabled=${syncing} onClick=${() => run("sync")}>${syncing ? "가져오는 중… (1~2분)" : "쿠팡에서 새로 가져오기"}</button></div>
    ${late && html`<div className="card warn">PC 프로그램이 1분 넘게 응답하지 않습니다. PC가 켜져 있는지 확인하세요. 켜져 있으면 늦어도 1시간 안에 처리됩니다.</div>`}
    <${Body} d=${d} store=${store} run=${run} load=${load} />
    ${mine.length > 0 && html`<div className="card"><h3>최근 작업</h3>${mine.slice(0, 6).map(j => html`<div key=${j.id} className="row" style=${{ padding: "5px 0", alignItems: "flex-start" }}>
      <span className="muted" style=${{ width: 84 }}>${fmt(j.requested_at)}</span><span className=${"badge " + JOB_ST[j.status][1]}>${JOB_ST[j.status][0]}</span><span>${JOB_LABEL[j.kind]}${j.payload && j.payload.name ? ` · ${j.payload.name}` : ""}</span>
      ${j.result && html`<span className="muted" style=${{ flex: 1, minWidth: 200 }}>${j.result}</span>`}</div>`)}</div>`}
  </div>`;
}

// ───────── 즉시할인쿠폰 ─────────
function InstantForm({ d, used, run, onClose }) {
  const end0 = () => { const e = cpnTomorrow(); e.setDate(e.getDate() + 7); e.setMinutes(-1); return e; };
  const [f, setF] = useState({ name: "", type: "PRICE", discount: "", max: "", start: localInput(cpnTomorrow()), end: localInput(end0()) }), [ids, setIds] = useState([]), [busy, setBusy] = useState(false);
  const set = (k, v) => setF(x => ({ ...x, [k]: v }));
  const disc = Number(f.discount), low = minPrice(d, ids), rate = f.type === "RATE";
  const problem = !f.name.trim() ? "쿠폰 이름을 적어 주세요" : rate ? (!(disc >= 1 && disc <= 99 && Number.isInteger(disc)) ? "할인율은 1~99 사이 숫자로 적어 주세요" : !(Number(f.max) >= 10 && Number(f.max) % 10 === 0) ? "최대 할인금액을 10원 단위로 적어 주세요" : "")
    : !(disc >= 10 && disc % 10 === 0) ? "할인 금액을 10원 단위로 적어 주세요" : "";
  const bad = problem || (!ids.length ? "상품을 골라 주세요" : !rate && low && disc >= low ? `할인 금액이 가장 싼 옵션(${won(low)})보다 크거나 같습니다` : !(new Date(f.start) > new Date()) ? "시작 시각은 지금보다 뒤여야 합니다" : !(new Date(f.end) > new Date(f.start)) ? "종료 시각을 확인해 주세요" : "");
  async function save() {
    const txt = rate ? `${disc}% (최대 ${won(f.max)})` : won(disc) + (f.type === "FIXED_WITH_QUANTITY" ? " (수량마다)" : "");
    const big = !rate && low && disc / low >= 0.3 ? `\n\n⚠ 가장 싼 옵션(${won(low)}) 기준 ${Math.round(disc / low * 100)}% 할인입니다.` : rate && disc >= 30 ? "\n\n⚠ 할인율이 30% 이상입니다." : "";
    if (!confirm(`쿠팡에 즉시할인쿠폰을 만듭니다.\n\n이름: ${f.name.trim()}\n할인: ${txt}\n상품: 옵션 ${ids.length}개\n기간: ${f.start.replace("T", " ")} ~ ${f.end.replace("T", " ")}${big}\n\n시작하면 판매가에서 바로 할인됩니다. 만들까요?`)) return;
    setBusy(true);
    if (await run("create_instant", { name: f.name.trim(), type: f.type, discount: disc, max_discount: Number(f.max) || null, start_at: new Date(f.start).toISOString(), end_at: new Date(f.end).toISOString(), ids })) onClose(); else setBusy(false);
  }
  return html`<div className="card"><div className="card-head"><h3>새 즉시할인쿠폰</h3><button className="btn ghost sm" onClick=${onClose}>닫기</button></div>
    <div className="grid2">
      <div className="field"><label>쿠폰 이름</label><input className="in" maxLength="45" value=${f.name} onChange=${e => set("name", e.target.value)} placeholder="예: 건기식 2,000원 할인" /></div>
      <div className="field"><label>할인 방식</label><select className="in" value=${f.type} onChange=${e => set("type", e.target.value)}><option value="PRICE">금액 할인 (원)</option><option value="FIXED_WITH_QUANTITY">수량마다 금액 할인 (원 × 개수)</option><option value="RATE">비율 할인 (%)</option></select></div>
      <div className="field"><label>${rate ? "할인율 (%)" : "할인 금액 (원)"}</label><input className="in" type="number" min="1" value=${f.discount} onChange=${e => set("discount", e.target.value)} /></div>
      ${rate ? html`<div className="field"><label>최대 할인금액 (원)</label><input className="in" type="number" min="10" step="10" value=${f.max} onChange=${e => set("max", e.target.value)} /></div>` : html`<div></div>`}
      <div className="field"><label>시작</label><input className="in" type="datetime-local" value=${f.start} onChange=${e => set("start", e.target.value)} /></div>
      <div className="field"><label>종료</label><input className="in" type="datetime-local" value=${f.end} onChange=${e => set("end", e.target.value)} /></div></div>
    <div className="field"><label>쿠폰을 적용할 상품</label><${OptionPicker} d=${d} value=${ids} onChange=${setIds} used=${used} /></div>
    <div className="row"><button className="btn pri" disabled=${busy || !!bad} onClick=${save}>쿠팡에 쿠폰 만들기</button>${bad && html`<span className="muted">${bad}</span>`}</div></div>`;
}

function InstantDetail({ c, d, used, run }) {
  const [sel, setSel] = useState([]), [adding, setAdding] = useState(false), [add, setAdd] = useState([]), [sep, setSep] = useState("\n"), [msg, setMsg] = useState(""), [q, setQ] = useState("");
  const ids = c.vendor_item_ids || [], name = i => d.byId[i] ? `${d.byId[i].product_name} ${d.byId[i].item_name}` : "";
  const rows = ids.filter(i => !q.trim() || `${name(i)} ${i}`.toLowerCase().includes(q.trim().toLowerCase())).sort((a, b) => (name(a) || "힣").localeCompare(name(b) || "힣"));
  const all = rows.length > 0 && rows.every(i => sel.includes(i));
  const copy = () => navigator.clipboard.writeText(sel.join(sep)).then(() => setMsg(`옵션ID ${sel.length}개 복사됨 → Wing의 할인쿠폰 메뉴에서 '상품해지'에 붙여넣으세요`), () => setMsg("복사가 안 됐습니다. 다시 눌러 주세요"));
  const addOpt = { ...d, options: d.options.filter(o => !ids.includes(o.vendor_item_id)) };
  async function doAdd() {
    const low = minPrice(d, add);
    if (c.discount_type === "PRICE" && Number(c.discount) > 0 && low && Number(c.discount) >= low) { alert(`할인 금액(${won(c.discount)})이 고른 옵션의 판매가(${won(low)})보다 크거나 같습니다.`); return; }
    if (confirm(`'${c.name}' 쿠폰(${instantText(c)})에 옵션 ${add.length}개를 추가할까요?\n바로 할인이 적용될 수 있습니다.`) && await run("add_items", { coupon_id: c.coupon_id, name: c.name, ids: add })) { setAdding(false); setAdd([]); }
  }
  return html`<div style=${{ background: "#fafbfc", borderRadius: 10, padding: 14 }}>
    <div className="row" style=${{ marginBottom: 8 }}><input className="in search" placeholder="적용 상품에서 찾기" value=${q} onChange=${e => setQ(e.target.value)} />
      <button className="btn sm" onClick=${() => setAdding(!adding)}>${adding ? "추가 닫기" : "+ 상품 추가"}</button><span className="sp"></span>
      <span className="muted">해지할 상품 ${sel.length}개</span><select className="in" style=${{ padding: "3px 6px", fontSize: 12.5 }} value=${sep} onChange=${e => setSep(e.target.value)}><option value=${"\n"}>줄바꿈으로 구분</option><option value=",">쉼표로 구분</option></select>
      <button className="btn sm" disabled=${!sel.length} onClick=${copy}>해지할 옵션ID 복사</button><a className="btn sm" href="https://wing.coupang.com/" target="_blank" rel="noopener">Wing 열기 ↗</a></div>
    ${msg && html`<div className="hint">${msg}</div>`}
    ${adding && html`<div style=${{ margin: "10px 0" }}><${OptionPicker} d=${addOpt} value=${add} onChange=${setAdd} used=${used} /><button className="btn pri sm" style=${{ marginTop: 8 }} disabled=${!add.length} onClick=${doAdd}>고른 ${add.length}개 추가 → 쿠팡</button></div>`}
    <div style=${{ maxHeight: 320, overflow: "auto" }}><table className="tbl"><thead><tr><th style=${{ width: 30 }}><input type="checkbox" checked=${all} onChange=${() => setSel(all ? sel.filter(i => !rows.includes(i)) : [...new Set([...sel, ...rows])])} /></th><th>상품</th><th>옵션ID</th><th>판매가</th></tr></thead><tbody>
      ${rows.map(i => html`<tr key=${i}><td><input type="checkbox" checked=${sel.includes(i)} onChange=${() => setSel(sel.includes(i) ? sel.filter(x => x !== i) : [...sel, i])} /></td>
        <td>${name(i) || html`<span className="muted">지금 상품 목록에 없는 옵션 (삭제된 상품일 수 있음)</span>`}</td><td className="mono">${i}</td><td>${d.byId[i] ? won(d.byId[i].sale_price) : ""}</td></tr>`)}</tbody></table></div></div>`;
}

function InstantCoupons({ d, run }) {
  const [creating, setCreating] = useState(false), [open, setOpen] = useState(null);
  const used = useMemo(() => { const m = {}; d.coupons.forEach(c => (c.vendor_item_ids || []).forEach(i => m[i] = c.name)); return m; }, [d.coupons]);
  const stop = c => { if (confirm(`'${c.name}' 쿠폰을 중단할까요?\n\n옵션 ${(c.vendor_item_ids || []).length}개의 할인이 모두 끝나고, 되돌릴 수 없습니다.\n(일부 상품만 빼려면 '상품 보기'에서 옵션ID를 복사해 Wing 상품해지를 쓰세요)`)) run("expire_instant", { coupon_id: c.coupon_id, name: c.name }); };
  return html`<div>
    ${creating ? html`<${InstantForm} d=${d} used=${used} run=${run} onClose=${() => setCreating(false)} />` : ""}
    <div className="card"><div className="card-head"><h3>즉시할인쿠폰 ${d.coupons.length}개</h3>${!creating && html`<button className="btn pri" onClick=${() => setCreating(true)}>+ 새 쿠폰</button>`}</div>
      <div className="scroll"><table className="tbl"><thead><tr><th>쿠폰</th><th>할인</th><th>적용 옵션</th><th>기간</th><th></th></tr></thead><tbody>
        ${d.coupons.map(c => html`<${React.Fragment} key=${c.coupon_id}><tr>
          <td><b>${c.name}</b><div className="muted mono">${c.coupon_id}</div>${c.status !== "APPLIED" && html`<span className="badge b-gray">${c.status === "STANDBY" ? "시작 전" : c.status === "PAUSED" ? "일시정지" : c.status}</span>`}</td>
          <td>${instantText(c)}${nameMismatch(c) && html`<div><span className="badge b-red">이름과 금액이 다름</span></div>`}</td>
          <td>${(c.vendor_item_ids || []).length}개</td>
          <td className="nowrap">${fmt(c.start_at)}<br />~ ${String(c.end_at || "").slice(0, 4)}/${fmt(c.end_at)}${daysLeft(c.end_at) < 3 && html`<div><span className="badge b-amber">곧 끝남</span></div>`}</td>
          <td className="nowrap"><button className="btn sm" onClick=${() => setOpen(open === c.coupon_id ? null : c.coupon_id)}>${open === c.coupon_id ? "닫기" : "상품 보기"}</button> <button className="btn sm" onClick=${() => stop(c)}>중단</button></td></tr>
          ${open === c.coupon_id && html`<tr><td colspan="5"><${InstantDetail} c=${c} d=${d} used=${used} run=${run} /></td></tr>`}<//>`)}
        ${!d.coupons.length && html`<tr><td colspan="5" className="empty">진행 중인 즉시할인쿠폰이 없습니다.</td></tr>`}</tbody></table></div></div></div>`;
}

// ───────── 다운로드쿠폰 ─────────
const newPolicy = () => ({ min: "", discount: "", max: "" });
function DownloadForm({ d, used, store, init, onClose, load }) {
  const [f, setF] = useState(() => ({ title: (init && init.title) || "", type: (init && init.policies[0] && init.policies[0].type) || "PRICE", days: (init && init.days) || 3, auto: init ? init.auto_renew || init.state !== "active" : true, until: "", when: "asap", start: localInput(cpnTomorrow()), daily: (init && init.policies[0] && init.policies[0].daily) || 1 }));
  const [pol, setPol] = useState(() => init && init.policies.length ? init.policies.map(p => ({ min: p.min, discount: p.discount, max: p.max || "" })) : [newPolicy()]);
  const [ids, setIds] = useState(() => init ? init.vendor_item_ids.filter(i => d.byId[i]) : []), [busy, setBusy] = useState(false);
  const set = (k, v) => setF(x => ({ ...x, [k]: v })), setP = (i, k, v) => setPol(a => a.map((p, n) => n === i ? { ...p, [k]: v } : p));
  const rate = f.type === "RATE", days = Number(f.days);
  const polBad = pol.map(p => { const m = Number(p.min), x = Number(p.discount); return !(m > 0) || !(x > 0) ? "할인 조건을 모두 적어 주세요" : rate ? (x > 99 || !Number.isInteger(x) ? "할인율은 1~99 사이입니다" : !(Number(p.max) >= 10 && Number(p.max) % 10 === 0) ? "최대 할인금액을 10원 단위로 적어 주세요" : "") : x % 10 ? "할인 금액은 10원 단위입니다" : x >= m ? "할인 금액이 최소 구매금액보다 작아야 합니다" : ""; }).find(Boolean);
  const bad = (!f.title.trim() ? "쿠폰 이름을 적어 주세요" : polBad)
    || (!(days >= 1 && days <= 90 && Number.isInteger(days)) ? "기간은 1~90일입니다" : !ids.length ? "상품을 골라 주세요" : ids.length > 100 ? "쿠팡 규칙상 옵션은 100개까지입니다" : f.when === "at" && !(new Date(f.start) - Date.now() > 65 * 60e3) ? "시작은 지금부터 1시간 10분 뒤 이후로 정해 주세요 (쿠팡 규칙)" : "");
  const policies = pol.map(p => ({ title: f.title.trim(), type: f.type, min: Number(p.min), discount: Number(p.discount), max: rate ? Number(p.max) : null, daily: Number(f.daily) || 1 }));
  async function save() {
    const auto = f.auto;
    const big = policies.some(p => (rate ? p.discount / 100 : p.discount / p.min) >= 0.3) ? "\n\n⚠ 할인이 구매금액의 30% 이상인 조건이 있습니다." : "";
    if (!confirm(`쿠팡에 다운로드쿠폰을 만듭니다.\n\n이름(고객에게 보임): ${f.title.trim()}\n${policies.map(p => "· " + policyText(p)).join("\n")}\n상품: 옵션 ${ids.length}개\n기간: ${days}일 (${f.when === "asap" ? "약 1시간 뒤 시작" : f.start.replace("T", " ") + " 시작"})\n자동 재등록: ${auto ? (f.until ? f.until + "까지 반복" : "끄기 전까지 계속 반복") : "안 함"}${big}\n\n만들까요?`)) return;
    setBusy(true);
    const row = { store_id: store.id, days, vendor_item_ids: ids, auto_renew: auto, renew_until: auto && f.until ? f.until : null };
    const { error } = await sb.from("cs_coupon_plans").insert({ ...row, state: "new", title: f.title.trim(), policies, first_start: f.when === "at" ? new Date(f.start).toISOString() : null });
    setBusy(false);
    if (error) { alert(cpnErr(error)); return; }
    couponSignal(store.id); load(); onClose();
  }
  return html`<div className="card"><div className="card-head"><h3>${init ? "같은 설정으로 새 다운로드쿠폰" : "새 다운로드쿠폰"}</h3><button className="btn ghost sm" onClick=${onClose}>닫기</button></div>
    <div className="grid2"><div className="field"><label>쿠폰 이름 <span className="req">고객에게 보입니다</span></label><input className="in" maxLength="45" value=${f.title} onChange=${e => set("title", e.target.value)} placeholder="예: 3만원 이상 3천원 할인" /></div>
        <div className="field"><label>할인 방식</label><select className="in" value=${f.type} onChange=${e => set("type", e.target.value)}><option value="PRICE">금액 할인 (원)</option><option value="RATE">비율 할인 (%)</option></select></div></div>
      <div className="field"><label>할인 조건 (최대 3개)</label>${pol.map((p, i) => html`<div key=${i} className="row" style=${{ marginBottom: 6 }}>
        <input className="in" style=${{ width: 120 }} type="number" min="0" value=${p.min} onChange=${e => setP(i, "min", e.target.value)} placeholder="30000" />원 이상 사면
        <input className="in" style=${{ width: 100 }} type="number" min="0" value=${p.discount} onChange=${e => setP(i, "discount", e.target.value)} placeholder=${rate ? "10" : "3000"} />${rate ? "% 할인, 최대" : "원 할인"}
        ${rate && html`<input className="in" style=${{ width: 100 }} type="number" min="0" value=${p.max} onChange=${e => setP(i, "max", e.target.value)} placeholder="5000" />원`}
        ${pol.length > 1 && html`<button className="btn ghost sm" onClick=${() => setPol(pol.filter((_, n) => n !== i))}>빼기</button>`}</div>`)}
        ${pol.length < 3 && html`<div><button className="btn sm" onClick=${() => setPol([...pol, newPolicy()])}>+ 조건 추가</button></div>`}</div>
      <div className="grid2"><div className="field"><label>한 사람이 하루에 받을 수 있는 개수</label><input className="in" type="number" min="1" max="9999" value=${f.daily} onChange=${e => set("daily", e.target.value)} /></div>
        <div className="field"><label>시작</label><div className="row"><select className="in" value=${f.when} onChange=${e => set("when", e.target.value)}><option value="asap">가능한 빨리 (약 1시간 뒤)</option><option value="at">시각 정하기</option></select>${f.when === "at" && html`<input className="in" type="datetime-local" value=${f.start} onChange=${e => set("start", e.target.value)} />`}</div></div></div>
    <div className="field"><label>쿠폰 기간</label><div className="row">${[1, 3, 5, 7, 14].map(n => html`<button key=${n} className=${"chip " + (days === n ? "on" : "")} onClick=${() => set("days", n)}>${n}일</button>`)}<input className="in" style=${{ width: 80 }} type="number" min="1" max="90" value=${f.days} onChange=${e => set("days", e.target.value)} />일</div></div>
    <div className="hint" style=${{ marginBottom: 10 }}><label className="row" style=${{ cursor: "pointer" }}><input type="checkbox" checked=${f.auto} onChange=${e => set("auto", e.target.checked)} /><b>만료되면 자동으로 새로 등록</b></label>
      ${f.auto && html`<div className="row" style=${{ marginTop: 6 }}>언제까지 <input className="in" type="date" value=${f.until} min=${localInput(new Date()).slice(0, 10)} onChange=${e => set("until", e.target.value)} /><span>${f.until ? "까지만 반복합니다" : "비워 두면 끄기 전까지 계속 반복합니다"}</span></div>`}</div>
    <div className="field"><label>쿠폰을 적용할 상품</label><${OptionPicker} d=${d} value=${ids} onChange=${setIds} used=${used} max=${100} /></div>
    <div className="row"><button className="btn pri" disabled=${busy || !!bad} onClick=${save}>쿠팡에 쿠폰 만들기</button>${bad && html`<span className="muted">${bad}</span>`}</div></div>`;
}

// 자동 재등록 켜기·바꾸기: 며칠짜리로, 언제까지 반복할지
function RenewSet({ p, onSave, onClose }) {
  const [days, setDays] = useState(p.days), [until, setUntil] = useState(p.renew_until || ""), n = Number(days), ok = Number.isInteger(n) && n >= 1 && n <= 90;
  return html`<div className="hint"><div>지금 쿠폰은 <b>${fmt(p.coupon_end)}</b>까지 그대로 가고, 끝나면 같은 할인·상품으로 다시 등록합니다. 구매가 적은 새벽 4시쯤 바뀌도록 끝나는 시각을 맞추고, 바뀔 때 약 40분 비어 있습니다.</div>
    <div className="row" style=${{ marginTop: 6 }}>${[1, 3, 5, 7].map(x => html`<button key=${x} className=${"chip " + (n === x ? "on" : "")} onClick=${() => setDays(x)}>${x}일</button>`)}<input className="in" style=${{ width: 66, padding: "4px 8px" }} type="number" min="1" max="90" value=${days} onChange=${e => setDays(e.target.value)} />일마다</div>
    <div className="row" style=${{ marginTop: 6 }}><input className="in" style=${{ padding: "4px 8px" }} type="date" min=${localInput(new Date()).slice(0, 10)} value=${until} onChange=${e => setUntil(e.target.value)} />${until ? "까지 반복" : "비우면 계속 반복"}</div>
    <div className="row" style=${{ marginTop: 8 }}><button className="btn pri sm" disabled=${!ok} onClick=${() => onSave(n, until || null)}>${p.auto_renew ? "저장" : "자동 재등록 켜기"}</button><button className="btn ghost sm" onClick=${onClose}>취소</button>${!ok && html`<span className="err" style=${{ margin: 0 }}>1~90일로 적어 주세요</span>`}</div></div>`;
}

function planBadge(p) {
  if (p.state === "error") return ["확인 필요", "b-red"];
  if (p.state === "ended") return ["끝남", "b-gray"];
  if (p.state === "new" || p.state === "import") return [p.state === "new" ? "쿠팡에 등록 중" : "가져오는 중", "b-blue"];
  return new Date(p.coupon_start) > new Date() ? ["시작 전", "b-blue"] : new Date(p.coupon_end) > new Date() ? ["진행 중", "b-green"] : ["재등록 중", "b-amber"];
}
function DownloadCoupons({ d, store, run, load }) {
  const [form, setForm] = useState(null), [showEnd, setShowEnd] = useState(false), [open, setOpen] = useState(null), [renew, setRenew] = useState(null);
  const live = d.plans.filter(p => p.state !== "ended"), rows = showEnd ? d.plans : live;
  const used = useMemo(() => { const m = {}; live.filter(p => p.state === "active").forEach(p => p.vendor_item_ids.forEach(i => m[i] = p.title)); return m; }, [d.plans]);
  const patch = async (p, v) => { const { error } = await sb.from("cs_coupon_plans").update(v).match({ id: p.id, store_id: p.store_id }); if (error) alert(cpnErr(error)); else { couponSignal(store.id); load(); } };
  function toggle(p) {
    if (!p.auto_renew) { setRenew(renew === p.id ? null : p.id); return; }
    if (p.next_id) { if (confirm(`자동 재등록을 끌까요?\n\n미리 등록해 둔 다음 쿠폰(${fmt(p.next_start)} 시작)도 함께 취소합니다. 지금 쿠폰은 ${fmt(p.coupon_end)}까지 그대로 갑니다.`)) run("cancel_next", { plan_id: p.id, name: p.title }); return; }
    if (confirm(`자동 재등록을 끌까요?\n지금 쿠폰은 ${fmt(p.coupon_end)}까지 그대로 갑니다.`)) patch(p, { auto_renew: false });
  }
  async function stop(p) { if (confirm(`'${p.title}' 쿠폰을 지금 중단할까요?\n\n자동 재등록도 꺼지고, 되돌릴 수 없습니다.`)) { await sb.from("cs_coupon_plans").update({ auto_renew: false }).match({ id: p.id, store_id: p.store_id }); run("stop_plan", { plan_id: p.id, name: p.title }); } }
  // 다시 시도: 한 번이라도 등록됐던 쿠폰은 이어서, 처음부터 실패한 것은 새로
  const retry = p => patch(p, { state: p.coupon_end ? "active" : p.coupon_id && !p.title ? "import" : "new", attempts: 0, next_try_at: null, after_end_only: false });
  return html`<div>
    ${form && html`<${DownloadForm} key=${form.id || "new"} d=${d} used=${used} store=${store} init=${form.id ? form : null} load=${load} onClose=${() => setForm(null)} />`}
    <div className="card"><div className="card-head"><h3>다운로드쿠폰 ${live.length}개</h3><label className="row muted"><input type="checkbox" checked=${showEnd} onChange=${e => setShowEnd(e.target.checked)} />끝난 것도 보기</label>
        ${!form && html`<button className="btn pri" onClick=${() => setForm({})}>+ 새 쿠폰</button>`}</div>
      <div className="muted" style=${{ marginBottom: 8 }}>Wing에서 만든 쿠폰도 함께 보입니다. '자동 재등록'을 켜면 끝날 때마다 같은 조건으로 다시 등록합니다 (PC가 켜져 있어야 됩니다).</div>
      <div className="scroll"><table className="tbl"><thead><tr><th>쿠폰</th><th>할인 조건</th><th>지금 쿠폰</th><th>자동 재등록</th><th></th></tr></thead><tbody>
        ${rows.map(p => { const [l, cls] = planBadge(p), run1 = p.state === "active"; return html`<${React.Fragment} key=${p.id}><tr className=${p.state === "ended" ? "dim" : ""}>
          <td><b>${p.title || `쿠폰 ${p.coupon_id}`}</b><div><span className=${"badge " + cls}>${l}</span></div><button className="btn ghost sm" style=${{ padding: "2px 0" }} onClick=${() => setOpen(open === p.id ? null : p.id)}>옵션 ${p.vendor_item_ids.length}개 ${open === p.id ? "▴" : "▾"}</button></td>
          <td>${(p.policies || []).map((x, i) => html`<div key=${i}>${policyText(x)}</div>`)}</td>
          <td className="nowrap">${p.coupon_end ? html`${fmt(p.coupon_start)}<br />~ ${fmt(p.coupon_end)}<div className="muted mono">${p.coupon_id}${p.usage_count ? ` · 할인된 금액 ${won(p.usage_count)}` : ""}</div>` : "-"}</td>
          <td style=${{ minWidth: 220 }}>${p.state !== "ended" && html`<label className="row" style=${{ cursor: "pointer" }}><input type="checkbox" checked=${p.auto_renew} disabled=${!run1} onChange=${() => toggle(p)} /><b>${p.auto_renew ? `켜짐 · ${p.days}일마다` : "꺼짐"}</b>${p.auto_renew && run1 && !p.next_id && html`<button className="btn ghost sm" onClick=${e => { e.preventDefault(); setRenew(renew === p.id ? null : p.id); }}>바꾸기</button>`}</label>`}
            ${renew === p.id && run1 && html`<${RenewSet} p=${p} onClose=${() => setRenew(null)} onSave=${(days, renew_until) => { setRenew(null); patch(p, { auto_renew: true, days, renew_until, next_try_at: null, attempts: 0 }); }} />`}
            ${p.auto_renew && p.renew_until && html`<div className="muted">${p.renew_until}까지</div>`}${p.next_id && html`<div className="muted">다음 쿠폰 예약됨: ${fmt(p.next_start)} ~ ${fmt(p.next_end)}</div>`}
            ${p.rounds > 1 && html`<div className="muted">지금까지 ${p.rounds}번 등록</div>`}
            ${p.last_result && html`<div className=${p.state === "error" || p.attempts > 0 ? "err" : "muted"} style=${{ marginTop: 4 }}>${p.last_result}</div>`}</td>
          <td className="nowrap">${p.state === "error" && html`<button className="btn pri sm" onClick=${() => retry(p)}>다시 시도</button> `}${p.title && html`<button className="btn sm" onClick=${() => { setForm(p); window.scrollTo(0, 0); }}>복사</button> `}
            ${p.state === "active" || (p.state === "error" && p.coupon_end) ? html`<button className="btn sm" onClick=${() => stop(p)}>중단</button>` : p.state === "error" ? html`<button className="btn sm" onClick=${() => patch(p, { state: "ended", auto_renew: false })}>치우기</button>` : ""}</td></tr>
          ${open === p.id && html`<tr><td colspan="5"><div style=${{ background: "#fafbfc", borderRadius: 10, padding: 12, fontSize: 13 }}>${p.vendor_item_ids.map(i => html`<div key=${i}>${d.byId[i] ? `${d.byId[i].product_name} · ${d.byId[i].item_name}` : "목록에 없는 옵션"} <span className="mono muted">${i}</span></div>`)}</div></td></tr>`}<//>`; })}
        ${!rows.length && html`<tr><td colspan="5" className="empty">아직 만든 다운로드쿠폰이 없습니다. '+ 새 쿠폰'을 눌러 시작하세요.</td></tr>`}</tbody></table></div></div></div>`;
}
