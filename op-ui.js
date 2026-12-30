// 주문처리 화면: 상품 목록 · 발주 파일 만들기 · 송장 취합
// index.html 의 html / sb / React 를 그리는 시점에 쓴다. 주문 파일은 브라우저 안에서만 읽는다(서버로 안 보냄).
// 도매처 목록은 DB(op_suppliers)에서 읽어 opSetSuppliers 로 넣는다. 'skip' = 발주 안 함(도매처 아님)
const OP_BUILTIN = [{ key: "ms", name: "엠에스", builtin: true, sort: 1, site: "msgood4u.com" }, { key: "bio77", name: "77바이오", builtin: true, sort: 2, site: "77bio" },
  { key: "upick", name: "유픽", builtin: true, sort: 3, site: "upickb2b.com" }];
let OP_SUP = [...OP_BUILTIN.map(s => [s.key, s.name]), ["skip", "발주 안 함"]];
const OP_PALETTE = ["b-blue", "b-violet", "b-green", "b-amber", "b-red"];
let SUP_CLS = { skip: "b-gray" };
function opSetSuppliers(list) {
  OP_SUP = [...list.map(s => [s.key, s.name]), ["skip", "발주 안 함"]];
  SUP_CLS = { skip: "b-gray" }; list.forEach((s, i) => SUP_CLS[s.key] = OP_PALETTE[i % OP_PALETTE.length]);
}
const supLabel = k => (OP_SUP.find(s => s[0] === k) || [k, k ? "삭제된 도매처" : "-"])[1];
const SupBadge = ({ k }) => html`<span className=${"badge " + (SUP_CLS[k] || "b-gray")}>${supLabel(k)}</span>`;
const usesAddr2 = s => s.key === "bio77" || !!(s.order_tpl && s.order_tpl.cols && s.order_tpl.cols.some(c => c.field === "addr2" || c.field === "addr1"));

function saveBytes(name, bytes) {
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/octet-stream" }));
  const a = document.createElement("a"); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
const fileTime = f => { const d = new Date(f.lastModified); return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };
const short = (s, n = 26) => { s = s || ""; return s.length > n ? s.slice(0, n) + "…" : s; };

// 파일 놓는 곳
function Drop({ label, sub, multiple, onFiles, files }) {
  const [over, setOver] = useState(false);
  const pick = list => { const fs = [...(list || [])]; if (fs.length) onFiles(fs); };
  return html`<label className=${"drop" + (over ? " over" : "")}
      onDragOver=${e => { e.preventDefault(); setOver(true); }} onDragLeave=${() => setOver(false)}
      onDrop=${e => { e.preventDefault(); setOver(false); pick(e.dataTransfer.files); }}>
    <input type="file" multiple=${!!multiple} accept=".xlsx,.xls,.csv,.md" onChange=${e => { pick(e.target.files); e.target.value = ""; }} />
    <div className="drop-ic">⇪</div>
    <div><b>${label}</b><div className="muted">${sub || "끌어다 놓거나 눌러서 고르세요"}</div></div>
    ${files && files.length > 0 && html`<div className="drop-files">${files.map(f => html`<span key=${f.name} className="pill">${short(f.name, 34)} · ${fileTime(f)}</span>`)}</div>`}
  </label>`;
}
const Checks = ({ list }) => html`<ul className="checks">${list.map((c, i) => html`<li key=${i} className=${c.ok ? "ok" : "ng"}><span>${c.ok ? "✓" : "!"}</span>${c.label}</li>`)}</ul>`;
const Stat = ({ n, l, tone, onClick }) => html`<button className=${"kpi " + (tone || "")} onClick=${onClick}><div className="n">${n}</div><div className="l">${l}</div></button>`;

// ───────── 상품 목록 ─────────
function ProductForm({ storeId, init, onSaved, onCancel, compact }) {
  const [f, setF] = useState(init || { coupang_name: "", supplier: OP_SUP[0][0], code: "", order_name: "", note: "" });
  const [busy, setBusy] = useState(false);
  const set = (k, v) => setF(x => ({ ...x, [k]: v })), cost = useCostFields(storeId, f);
  async function save() {
    const name = OPCore.normSpace(f.coupang_name);
    if (cost.bad) { alert(cost.bad); return; }
    if (!name) { alert("쿠팡 상품명을 넣어 주세요"); return; }
    if (f.supplier !== "skip" && !String(f.code || "").trim()) { alert("도매처 상품코드를 넣어 주세요"); return; }
    setBusy(true);
    const row = { store_id: storeId, coupang_name: name, supplier: f.supplier, code: String(f.code || "").trim() || null,
      order_name: String(f.order_name || "").trim() || null, note: String(f.note || "").trim() || null, updated_at: new Date().toISOString() };
    if (init && init.id && init.coupang_name !== name) await sb.from("op_products").delete().eq("id", init.id);
    const { error } = await sb.from("op_products").upsert(row, { onConflict: "store_id,coupang_name" });
    const note = error ? error.message : await cost.save().catch(e => "도매가를 저장하지 못했습니다: " + e.message);
    setBusy(false);
    if (note) alert(note); if (!error) onSaved && onSaved();
  }
  return html`<div className=${"pform" + (compact ? " compact" : "")}>
    ${!compact && html`<div className="field wide"><label>쿠팡 상품명 (등록상품명 전체)</label>
      <textarea className="in" rows="2" value=${f.coupang_name} onChange=${e => set("coupang_name", e.target.value)} placeholder="쿠팡 주문목록의 '등록상품명'을 그대로 붙여 넣으세요"></textarea></div>`}
    <div className="field"><label>도매처</label><select className="in" value=${f.supplier} onChange=${e => set("supplier", e.target.value)}>
      ${OP_SUP.map(([k, l]) => html`<option key=${k} value=${k}>${l}</option>`)}</select></div>
    <div className="field"><label>도매처 상품코드</label><input className="in mono" value=${f.code || ""} onChange=${e => set("code", e.target.value)} disabled=${f.supplier === "skip"} /></div>
    <div className="field grow"><label>도매처 상품명 (발주서에 적는 이름)</label><input className="in" value=${f.order_name || ""} onChange=${e => set("order_name", e.target.value)} disabled=${f.supplier === "skip"} /></div>
    <div className="field grow"><label>메모</label><input className="in" value=${f.note || ""} onChange=${e => set("note", e.target.value)} placeholder=${f.supplier === "skip" ? "예: 건강산 발주, 자체 출고" : "예: 12-08부터 엠에스"} /></div>
    ${cost.ui}
    <div className="field btns"><button className="btn pri" onClick=${save} disabled=${busy}>${busy ? "저장 중" : "저장"}</button>
      ${onCancel && html`<button className="btn ghost" onClick=${onCancel}>취소</button>`}</div>
  </div>`;
}

function ProductList({ store, products, reload }) {
  const [q, setQ] = useState(""), [sup, setSup] = useState("ALL"), [edit, setEdit] = useState(null), [adding, setAdding] = useState(false), [opts, setOpts] = useState(null), [link, setLink] = useState(null), [allUn, setAllUn] = useState(false);
  const { v, err, reload: reloadCost } = usePlCost(store, products);
  const again = () => { reload(); reloadCost(); };
  const noCost = p => !!v && p.supplier !== "skip" && !v.costOf(p);
  const rows = products.filter(p => (sup === "ALL" || (sup === "NOCOST" ? noCost(p) : p.supplier === sup)) && (!q || (p.coupang_name + " " + (p.order_name || "") + " " + (p.code || "")).toLowerCase().includes(q.toLowerCase())));
  async function del(p) {
    if (!confirm(`상품 목록에서 지울까요?\n\n${p.coupang_name}\n\n지우면 이 상품 주문은 '미배정'으로 나오고, 손익 분석에서도 순이익이 빠집니다.`)) return;
    const { error } = await sb.from("op_products").delete().eq("id", p.id); if (error) alert(error.message); else again();
  }
  const count = k => products.filter(p => p.supplier === k).length, need = products.filter(noCost).length, num = { textAlign: "right", whiteSpace: "nowrap" };
  return html`<div>
    <div className="page-head"><div><h2>상품 목록</h2><p className="muted">쿠팡 상품과 도매처 상품을 짝지어 두면 <b>발주 파일</b>과 <b>손익 분석</b>이 이 목록대로 만들어집니다. 상품명은 <b>전체가 똑같을 때만</b> 맞춥니다.</p></div>
      <button className="btn pri" onClick=${() => { setAdding(!adding); setEdit(null); }}>${adding ? "닫기" : "+ 상품 추가"}</button></div>
    ${err && html`<div className="card warn">${err}</div>`}
    ${adding && html`<div className="card"><${ProductForm} storeId=${store.id} onSaved=${() => { setAdding(false); again(); }} onCancel=${() => setAdding(false)} /></div>`}
    ${v && v.un.length > 0 && html`<div className="card warn"><h3>팔렸지만 이 목록에 없는 상품 ${v.un.length}개</h3><p className="muted">최근 60일 판매 기준입니다. 도매처와 상품코드를 정하면 발주 파일과 손익에 들어갑니다.</p>
      ${(allUn ? v.un : v.un.slice(0, 3)).map(u => html`<div key=${u.name} className="ua-row"><div className="ua-name"><b>${u.name}</b> <span className="muted">매출 ${plWon(u.net)}</span></div>
        ${link === u.name ? html`<${ProductForm} storeId=${store.id} compact init=${{ coupang_name: u.name, supplier: OP_SUP[0][0], code: "", order_name: "", note: "" }} onSaved=${() => { setLink(null); again(); }} onCancel=${() => setLink(null)} />` : html`<button className="btn sm" onClick=${() => setLink(u.name)}>도매처 정하기</button>`}</div>`)}
      ${v.un.length > 3 && html`<button className="btn ghost sm" onClick=${() => setAllUn(!allUn)}>${allUn ? "접기 ▴" : `${v.un.length - 3}개 더 보기 ▾`}</button>`}</div>`}
    <div className="card">
      <div className="toolbar">
        <div className="filters">${[["ALL", `전체 ${products.length}`], ...(need || sup === "NOCOST" ? [["NOCOST", `도매가 필요 ${need}`]] : []), ...OP_SUP.map(([k, l]) => [k, `${l} ${count(k)}`])].map(([k, l]) =>
          html`<button key=${k} className=${"chip" + (sup === k ? " on" : "")} onClick=${() => setSup(k)}>${l}</button>`)}</div>
        <input className="in search" placeholder="상품명·코드 검색" value=${q} onChange=${e => setQ(e.target.value)} />
      </div>
      <div className="scroll"><table className="tbl">
        <thead><tr><th>쿠팡 상품명</th><th>도매처</th><th>도매처 상품</th><th style=${{ textAlign: "right" }}>1개 도매가</th><th style=${{ textAlign: "right" }}>배송비</th><th>메모</th><th></th></tr></thead>
        <tbody>${rows.map(p => { if (edit === p.id) return html`<tr key=${p.id}><td colSpan="7"><div className="muted" style=${{ marginBottom: 6 }}>${p.coupang_name}</div>
            <${ProductForm} storeId=${store.id} init=${p} onSaved=${() => { setEdit(null); again(); }} onCancel=${() => setEdit(null)} /></td></tr>`;
          const c = v && v.costOf(p), ol = v ? v.opts[PL.norm(p.coupang_name)] || [] : [], odd = p.supplier === "skip" ? 0 : ol.filter(o => o.odd).length, h = v ? v.hist(p) : [];
          return html`<${React.Fragment} key=${p.id}><tr><td className="pname">${p.coupang_name}${ol.length > 0 && p.supplier !== "skip" && html`<div><button className="btn ghost sm" style=${{ padding: "2px 0" }} onClick=${() => setOpts(opts === p.id ? null : p.id)}>옵션 ${ol.length}개 ${opts === p.id ? "▴" : "▾"}</button>${odd > 0 && html` <span className="badge b-amber">수량 확인 ${odd}</span>`}</div>`}</td><td><${SupBadge} k=${p.supplier} /></td>
            <td>${p.order_name || "-"}<div className="mono muted">${p.code || ""}</div></td>
            <td style=${num}>${p.supplier === "skip" || !v ? "-" : c ? html`<b>${plWon(c.unit_cost)}</b>${h.length > 1 && html`<div className="muted" style=${{ fontSize: 12 }}>${plFrom(c.valid_from)}</div>`}` : html`<button className="btn pri sm" onClick=${() => { setEdit(p.id); setAdding(false); }}>입력</button>`}</td>
            <td style=${num}>${c ? plWon(c.ship_fee) : "-"}${c && c.rg_fee != null && html`<div className="muted" style=${{ fontSize: 12 }}>그로스 ${plWon(c.rg_fee)}</div>`}</td><td className="muted">${p.note || ""}</td>
            <td className="nowrap"><button className="btn sm" onClick=${() => { setEdit(p.id); setAdding(false); }}>수정</button> <button className="btn sm ghost" onClick=${() => del(p)}>삭제</button></td></tr>
            ${opts === p.id && html`<tr><td colSpan="7" style=${{ background: "#fafbfc" }}><${OptionUnits} store=${store} list=${ol} net=${v ? v.net : {}} reload=${reloadCost} /></td></tr>`}<//>`; })}
          ${!rows.length && html`<tr><td colSpan="7" className="empty">${products.length ? "조건에 맞는 상품이 없습니다" : "아직 등록한 상품이 없습니다. '+ 상품 추가'로 넣어 주세요."}</td></tr>`}</tbody>
      </table></div>
      <p className="muted">도매처와 상품코드가 같은 상품은 도매가를 함께 씁니다. 한 곳에서 바꾸면 모두 바뀝니다.</p>
    </div>
  </div>`;
}

// 미배정 상품 → 그 자리에서 상품 목록에 추가
function UnassignedBox({ storeId, items, onSaved, onDownload, orderCount }) {
  const [open, setOpen] = useState(null);
  return html`<div className="card warn">
    <div className="card-head"><h3>상품 목록에 없는 상품 ${items.length}종 · 주문 ${orderCount}건</h3>
      <button className="btn" onClick=${onDownload}>미배정 주문 ${orderCount}건 엑셀 받기</button></div>
    <p className="muted">어느 발주 파일에도 넣지 않았습니다. 도매처를 정해 주면 바로 다시 나눕니다. 보내지 않는 상품은 '발주 안 함'으로 두면 다음부터 묻지 않습니다.</p>
    ${items.map(([name, n]) => html`<div key=${name} className="ua-row">
      <div className="ua-name"><b>${name}</b> <span className="badge b-amber">${n}건</span></div>
      ${open === name ? html`<${ProductForm} storeId=${storeId} compact init=${{ coupang_name: name, supplier: OP_SUP[0][0], code: "", order_name: "", note: "" }}
          onSaved=${() => { setOpen(null); onSaved(); }} onCancel=${() => setOpen(null)} />`
        : html`<button className="btn sm" onClick=${() => setOpen(name)}>도매처 정하기</button>`}
    </div>`)}
  </div>`;
}

// ───────── 발주 파일 만들기 ─────────
function OrderFiles({ store, products, reloadProducts, suppliers }) {
  const [file, setFile] = useState(null), [orders, setOrders] = useState(null), [err, setErr] = useState("");
  const [excluded, setExcluded] = useState(new Set()), [addr, setAddr] = useState({}), [logged, setLogged] = useState({});
  async function onFiles([f]) {
    setErr(""); try {
      const { rows } = OPCore.readDeliveryList(await f.arrayBuffer(), f.name);
      setFile(f); setOrders(rows); setExcluded(new Set()); setAddr({}); setLogged({});
    } catch (e) { setErr(e.message); }
  }
  const productOrder = useMemo(() => [...new Set(products.filter(p => p.supplier === "ms").map(p => p.code))], [products]);
  const activeKeys = useMemo(() => new Set(suppliers.map(s => s.key)), [suppliers]);
  const assigned = useMemo(() => orders ? OPCore.assignOrders(orders, products, excluded, activeKeys) : [], [orders, products, excluded, activeKeys]);
  const by = useMemo(() => Object.fromEntries(suppliers.map(s => [s.key,
    OPCore.buildSupplierRows(assigned, s.key, { productOrder: s.key === "ms" ? productOrder : null, addrOverride: addr, needAddr2: usesAddr2(s) })])), [assigned, addr, productOrder, suppliers]);
  const checks = useMemo(() => orders ? OPCore.verifyOrders(assigned, by) : [], [assigned, by]);
  const unassigned = useMemo(() => { const m = {}; assigned.filter(a => a.status === "unassigned").forEach(a => m[a.product] = (m[a.product] || 0) + 1); return Object.entries(m); }, [assigned]);
  const cnt = s => assigned.filter(a => a.status === s).length;
  const toggle = id => setExcluded(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });

  async function download(sup) {
    if (checks.some(c => !c.ok) && !confirm("검증에서 확인이 필요한 항목이 있습니다. 그래도 파일을 만들까요?")) return;
    const S = suppliers.find(x => x.key === sup);
    if (usesAddr2(S) && by[sup].some(x => x.addrCheck) && !confirm("주소를 자동으로 나누기 애매한 주문이 있습니다(노란 표시). 확인하셨나요?")) return;
    let f; try { f = S.builtin ? OPCore.makeSupplierFile(sup, by[sup]) : OPCore.makeTemplateFile(S, by[sup]); } catch (e) { alert(e.message); return; }
    saveBytes(f.filename, f.bytes);
    if (!logged[sup]) {
      setLogged(x => ({ ...x, [sup]: true }));
      sb.from("op_runs").insert({ store_id: store.id, kind: "order", summary: { supplier: sup, orders: by[sup].length, qty: by[sup].reduce((n, x) => n + x.qty, 0), total: assigned.length, file: f.filename } }).then(() => {});
    }
  }
  function downloadUnassigned() {
    try { const f = OPCore.makeUnassignedFile(assigned); saveBytes(f.filename, f.bytes); } catch (e) { alert(e.message); }
  }
  const SupCard = ({ s }) => {
    const k = s.key, rows = by[k] || [], a2 = usesAddr2(s);
    return html`<div className="card">
      <div className="card-head"><h3><${SupBadge} k=${k} /> ${rows.length ? `${rows.length}건 · ${rows.reduce((n, x) => n + x.qty, 0)}개` : "오늘 주문 없음"}</h3>
        ${rows.length > 0 && html`<button className="btn pri" onClick=${() => download(k)}>${s.name} 발주 파일 받기${k === "ms" ? " (.xls)" : ""}</button>`}</div>
      ${rows.length > 0 && html`<div className="scroll"><table className="tbl">
        <thead><tr><th>순번</th><th>받는 분</th><th>도매처 상품</th><th>수량</th>${a2 ? html`<th>주소</th><th>나머지 주소</th>` : html`<th>주소</th>`}<th></th></tr></thead>
        <tbody>${rows.map(x => html`<tr key=${x.a.orderId + x.a.i} className=${x.addrCheck ? "hl" : ""}>
          <td className="mono">${x.seq}</td>
          <td><b>${x.name}</b>${x.a.nameFixed && html` <span className="badge b-amber" title="수취인이름 칸에 숫자가 있어 구매자 이름을 썼습니다">구매자명</span>`}<div className="muted mono">${x.a.orderId}</div></td>
          <td>${x.pname || x.code}<div className="muted mono">${x.code} · ${short(x.a.option, 18)}</div></td>
          <td>${x.qty > 1 ? html`<span className="badge b-blue">${x.qty}</span>` : x.qty}</td>
          ${a2 ? html`<td><input className="in addr" value=${x.addr1} onChange=${e => setAddr(m => ({ ...m, [x.a.orderId]: { base: e.target.value, rest: x.addr2 } }))} /></td>
              <td><input className="in addr" value=${x.addr2} onChange=${e => setAddr(m => ({ ...m, [x.a.orderId]: { base: x.addr1, rest: e.target.value } }))} />
                ${x.addrCheck && html`<div className="muted warn-t">자동으로 나누기 애매함 — 확인</div>`}</td>`
            : html`<td className="muted">${short(x.addr, 40)}</td>`}
          <td><button className="btn sm ghost" title="다른 곳에서 보내는 주문이면 이 파일에서 뺍니다" onClick=${() => toggle(x.a.orderId)}>빼기</button></td>
        </tr>`)}</tbody></table></div>`}
    </div>`;
  };
  const manual = assigned.filter(a => a.status === "manual"), skipped = assigned.filter(a => a.status === "skip");
  return html`<div>
    <div className="page-head"><div><h2>발주 파일 만들기</h2><p className="muted">쿠팡 '상품준비중' 주문목록을 올리면 상품 목록대로 도매처별 발주 파일(${suppliers.map(s => s.name).join(" · ")})을 나눠 만듭니다.</p></div></div>
    <${Drop} label="쿠팡 주문목록 (DeliveryList) 올리기" sub="파일은 이 브라우저 안에서만 읽습니다. 서버에 올라가지 않습니다." onFiles=${onFiles} files=${file ? [file] : []} />
    ${err && html`<div className="err">${err}</div>`}
    ${orders && html`<div>
      <div className="kpis">
        <${Stat} n=${assigned.length} l="쿠팡 주문" />
        ${suppliers.map(s => html`<${Stat} key=${s.key} n=${(by[s.key] || []).length} l=${s.name} tone=${(SUP_CLS[s.key] || "").replace("b-", "")} />`)}
        <${Stat} n=${cnt("skip") + cnt("manual")} l="발주 안 함 · 직접 뺌" /><${Stat} n=${cnt("unassigned")} l="상품 목록에 없음" tone=${cnt("unassigned") ? "red" : ""} />
      </div>
      ${unassigned.length > 0 && html`<${UnassignedBox} storeId=${store.id} items=${unassigned} onSaved=${reloadProducts}
        orderCount=${cnt("unassigned")} onDownload=${downloadUnassigned} />`}
      <div className="card"><h3>검증</h3><${Checks} list=${checks} /></div>
      ${suppliers.map(s => html`<div key=${s.key}>${SupCard({ s })}</div>`)}
      ${(manual.length > 0 || skipped.length > 0) && html`<div className="card"><h3>발주 파일에 넣지 않은 주문</h3>
        <table className="tbl"><tbody>
          ${manual.map(a => html`<tr key=${"m" + a.i}><td><span className="badge b-amber">직접 뺌</span></td><td><b>${a.name}</b></td><td>${short(a.product, 40)}</td><td>${a.qty}</td>
            <td><button className="btn sm" onClick=${() => toggle(a.orderId)}>다시 넣기</button></td></tr>`)}
          ${skipped.map(a => html`<tr key=${"s" + a.i}><td><span className="badge b-gray">발주 안 함</span></td><td><b>${a.name}</b></td><td>${short(a.product, 40)}</td><td>${a.qty}</td>
            <td className="muted">${(a.p && a.p.note) || ""}</td></tr>`)}
        </tbody></table></div>`}
    </div>`}
  </div>`;
}

// ───────── 송장 취합 → 쿠팡 대량 업로드 파일 ─────────
const COURIERS = ["CJ 대한통운", "로젠택배", "한진택배", "롯데택배", "우체국택배"];
function WaybillCollect({ store, products, suppliers }) {
  const [dlFile, setDlFile] = useState(null), [orders, setOrders] = useState(null), [wbFiles, setWbFiles] = useState([]);
  const [manual, setManual] = useState({}), [done, setDone] = useState(new Set()), [useDone, setUseDone] = useState(true), [err, setErr] = useState(""), [saved, setSaved] = useState(null);
  async function onDl([f]) {
    setErr(""); try {
      const { rows } = OPCore.readDeliveryList(await f.arrayBuffer(), f.name); setDlFile(f); setOrders(rows); setSaved(null);
      const ids = [...new Set(rows.map(r => r["주문번호"]).filter(Boolean))], d = new Set();
      for (let i = 0; i < ids.length; i += 200) {
        const { data } = await sb.from("cs_shipments").select("order_id").eq("store_id", store.id).eq("source", "upload").in("order_id", ids.slice(i, i + 200));
        (data || []).forEach(x => d.add(String(x.order_id)));
      }
      setDone(d);
    } catch (e) { setErr(e.message); }
  }
  async function onWb(fs) {
    const add = [];
    for (const f of fs) add.push({ file: f, ...OPCore.readWaybills(await f.arrayBuffer(), f.name, suppliers) });
    setWbFiles(x => [...x.filter(o => !add.some(a => a.file.name === o.file.name)), ...add]); setSaved(null);
  }
  const waybills = useMemo(() => wbFiles.flatMap(f => f.rows), [wbFiles]);
  const m = useMemo(() => orders ? OPCore.matchWaybills(orders, waybills, { done: useDone ? done : new Set(), manual }) : null, [orders, waybills, done, useDone, manual]);
  const checks = useMemo(() => m ? OPCore.verifyUpload(m) : [], [m]);
  const pmap = useMemo(() => new Map(products.map(p => [OPCore.normSpace(p.coupang_name), p])), [products]);
  const where = o => { const p = pmap.get(OPCore.normSpace(o["등록상품명"])); return p ? (p.supplier === "skip" ? (p.note || "발주 안 함") : supLabel(p.supplier)) : "상품 목록에 없음"; };
  const ok = m ? m.result.filter(x => x.status === "ok") : [], none = m ? m.result.filter(x => x.status === "none") : [], dn = m ? m.result.filter(x => x.status === "done") : [];
  const warn = ok.filter(x => x.qtyMismatch || x.how === "전화만" || x.how === "이름만");
  const bySrc = {}; ok.forEach(x => bySrc[x.w.kind || x.w.src] = (bySrc[x.w.kind || x.w.src] || 0) + 1);

  async function download() {
    if (!ok.length) return;
    if (checks.some(c => !c.ok) && !confirm("검증에서 확인이 필요한 항목이 있습니다. 그래도 파일을 만들까요?")) return;
    const today = OPCore.ymd(), since = new Date(today + "T00:00:00").toISOString();
    const { count } = await sb.from("op_runs").select("id", { count: "exact", head: true }).eq("store_id", store.id).eq("kind", "waybill").gte("ran_at", since);
    const f = OPCore.makeUploadFile(m, new Date(), count ? `_${count + 1}차` : "");
    saveBytes(f.filename, f.bytes);
    // 방금 파일에 넣은 주문은 바로 '이미 올림' 처리 → 같은 화면에서 송장을 더 올려 다시 받아도 중복으로 안 들어감
    setDone(d => new Set([...d, ...ok.map(x => String(x.o["주문번호"]))])); setUseDone(true);
    // 원송장 기록: CS 반품 회수 추적과 같은 날 2차 업로드 건너뛰기에 쓴다
    const rows = ok.map(x => ({ store_id: store.id, shipment_box_id: +x.o["묶음배송번호"] || +x.o["주문번호"], order_id: +x.o["주문번호"], courier: x.w.c, invoice_no: x.w.w,
      product_name: x.o["등록상품명"], customer_name: x.o["수취인이름"] || null, source: "upload", status: "UPLOAD", updated_at: new Date().toISOString() }));
    const uniq = [...new Map(rows.map(r => [r.shipment_box_id, r])).values()];
    const { error } = await sb.from("cs_shipments").upsert(uniq, { onConflict: "store_id,shipment_box_id" });
    await sb.from("op_runs").insert({ store_id: store.id, kind: "waybill", summary: { orders: orders.length, uploaded: ok.length, none: none.length, unused: m.unused.length, file: f.filename, sources: bySrc } });
    setSaved(error ? "파일은 받았지만 송장 기록 저장에 실패했습니다: " + error.message : `${f.filename} 을(를) 받았습니다. 쿠팡 Wing '배송관리 > 송장 일괄등록'에 올려 주세요.`);
  }
  return html`<div>
    <div className="page-head"><div><h2>송장 취합</h2><p className="muted">송장을 받을 때 쿠팡 주문목록을 <b>다시 내려받아</b> 올리고, 도매처 송장 파일들을 함께 올리면 쿠팡 대량 업로드 파일을 만듭니다.</p></div></div>
    <div className="grid2">
      <${Drop} label="① 쿠팡 주문목록 (다시 받은 것)" sub="아침 이후 들어온 주문까지 들어 있어야 합니다" onFiles=${onDl} files=${dlFile ? [dlFile] : []} />
      <${Drop} label="② 도매처 송장 파일 (여러 개)" sub=${"이지어드민 · 엠에스 · 77바이오 · 유픽" + suppliers.filter(s => !s.builtin && s.waybill_fmt).map(s => " · " + s.name).join("") + " · 직접 정리한 csv"} multiple onFiles=${onWb} />
    </div>
    ${err && html`<div className="err">${err}</div>`}
    ${wbFiles.length > 0 && html`<div className="card"><h3>올린 송장 파일</h3><table className="tbl"><tbody>
      ${wbFiles.map(f => html`<tr key=${f.file.name}><td>${f.error ? html`<span className="badge b-red">모름</span>` : html`<span className="badge b-gray">${f.kind}</span>`}</td>
        <td>${f.file.name}</td><td className="muted">저장 ${fileTime(f.file)}</td><td>송장 ${f.rows.length}건${f.total > f.rows.length ? html`<span className="muted"> (송장 없는 줄 ${f.total - f.rows.length})</span>` : ""}</td>
        <td><button className="btn sm ghost" onClick=${() => setWbFiles(x => x.filter(o => o !== f))}>빼기</button></td></tr>`)}
    </tbody></table></div>`}
    ${m && html`<div>
      <div className="kpis">
        <${Stat} n=${orders.length} l="쿠팡 주문" /><${Stat} n=${ok.length} l="송장 넣음" tone="green" />
        <${Stat} n=${none.length} l="송장 없는 주문" tone=${none.length ? "red" : ""} /><${Stat} n=${warn.length} l="확인 필요" tone=${warn.length ? "amber" : ""} />
        <${Stat} n=${m.unused.length} l="쿠팡에 없는 송장" />${dn.length > 0 && html`<${Stat} n=${dn.length} l="이미 올린 주문" />`}
      </div>
      <div className="card"><div className="card-head"><h3>검증</h3>
          <button className="btn pri" disabled=${!ok.length} onClick=${download}>쿠팡 업로드 파일 받기 (${ok.length}건)</button></div>
        <${Checks} list=${checks} />
        <div className="muted" style=${{ marginTop: 8 }}>출처별: ${Object.entries(bySrc).map(([k, n]) => `${k} ${n}`).join(" · ") || "-"}</div>
        ${dn.length > 0 && html`<label className="muted check-line"><input type="checkbox" checked=${useDone} onChange=${e => setUseDone(e.target.checked)} /> 오늘 이미 업로드 파일에 넣은 주문 ${dn.length}건은 건너뛰기</label>`}
        ${saved && html`<div className="ok">${saved}</div>`}</div>
      ${warn.length > 0 && html`<div className="card warn"><h3>확인 필요 ${warn.length}건</h3><p className="muted">송장은 넣었습니다. 아래 이유를 한 번 봐 주세요.</p>
        <table className="tbl"><thead><tr><th>받는 분</th><th>상품</th><th>이유</th><th>송장</th></tr></thead><tbody>
        ${warn.map(x => html`<tr key=${x.i}><td><b>${x.o["수취인이름"]}</b></td><td>${short(x.o["등록상품명"], 30)}</td>
          <td>${x.qtyMismatch && html`<span className="badge b-amber">수량 다름: 쿠팡 ${x.need} / 송장 ${x.w.q}</span> `}${(x.how === "전화만" || x.how === "이름만") && html`<span className="badge b-amber">${x.how}으로 맞춤 → 송장 이름 ${x.w.n}</span>`}</td>
          <td className="mono">${x.w.c} ${x.w.w}</td></tr>`)}</tbody></table></div>`}
      ${none.length > 0 && html`<div className="card"><h3>송장 없는 주문 ${none.length}건</h3><p className="muted">업로드 파일에서 뺐습니다. 송장을 알면 여기에 바로 넣을 수 있습니다.</p>
        <div className="scroll"><table className="tbl"><thead><tr><th>받는 분</th><th>상품</th><th>수량</th><th>원래 발주처</th><th>송장 직접 넣기</th></tr></thead><tbody>
        ${none.map(x => { const id = x.o["주문번호"], v = manual[id] || { c: "CJ 대한통운", w: "" };
          return html`<tr key=${x.i}><td><b>${x.o["수취인이름"]}</b><div className="muted mono">${id}</div></td><td>${short(x.o["등록상품명"], 30)}</td><td>${OPCore.orderQty(x.o)}</td>
            <td>${where(x.o)}${x.candidates > 1 ? html`<div className="muted">후보 송장 ${x.candidates}개 — 자동으로 고르지 않음</div>` : ""}</td>
            <td><div className="row nowrap"><select className="in" value=${v.c} onChange=${e => setManual(s => ({ ...s, [id]: { ...v, c: e.target.value } }))}>${COURIERS.map(c => html`<option key=${c}>${c}</option>`)}</select>
              <input className="in mono" style=${{ width: 140 }} placeholder="운송장번호" value=${v.w} onChange=${e => setManual(s => ({ ...s, [id]: { ...v, w: e.target.value } }))} /></div></td></tr>`; })}
        </tbody></table></div></div>`}
      ${m.unused.length > 0 && html`<div className="card"><h3>쿠팡 목록에 없는 송장 ${m.unused.length}건</h3><p className="muted">다른 판매처 주문으로 보고 넣지 않았습니다.</p>
        <table className="tbl"><tbody>${m.unused.map((w, i) => html`<tr key=${i}><td><b>${w.n}</b></td><td>${short(w.p, 34)}</td><td className="muted">${w.kind}</td><td className="mono">${w.c} ${w.w}</td></tr>`)}</tbody></table></div>`}
    </div>`}
  </div>`;
}

// ───────── 도매처 관리 ─────────
const FIELD_LABEL = Object.fromEntries(OPCore.ORDER_FIELDS);
const NEED_FIELDS = [["name", "받는 분 이름"], ["phone", "받는 분 전화"], ["addr|addr1", "주소"], ["code|pname", "상품코드 또는 상품명"], ["qty", "수량"]];
function fakeRow() {
  return [{ seq: 1, name: "홍길동", phone: "010-0000-0000", zip: "06236", addr: "서울특별시 강남구 테헤란로 123 101동 1001호 ( 역삼동 )", addr1: "서울특별시 강남구 테헤란로 123",
    addr2: "101동 1001호 ( 역삼동 )", msg: "문 앞", code: "CODE123", pname: "시험 상품", qty: 2, orderId: "30000000000000", buyer: "홍길동" }];
}
function SupplierEditor({ store, init, onSaved, onCancel }) {
  const [name, setName] = useState(init ? init.name : ""), [site, setSite] = useState(init ? init.site || "" : "");
  const [tplFile, setTplFile] = useState(null), [tplBuf, setTplBuf] = useState(null);
  const [tpl, setTpl] = useState(init && init.order_tpl ? { ...init.order_tpl } : null);
  const [wb, setWb] = useState(init && init.waybill_fmt ? { ...init.waybill_fmt, headers: init.waybill_fmt.headers || Object.values(init.waybill_fmt.map || {}) } : null);
  const [wbFile, setWbFile] = useState(null), [err, setErr] = useState(""), [busy, setBusy] = useState(false);
  async function onTpl([f]) {
    setErr(""); try { const buf = await f.arrayBuffer(); const a = OPCore.analyzeTemplate(buf, f.name);
      setTplFile(f); setTplBuf(buf); setTpl({ ...a, file_name: f.name }); if (!name) setName(f.name.replace(/\.[^.]+$/, "").replace(/[_\-\s]*\d{6,8}.*$/, "").slice(0, 20)); }
    catch (e) { setErr(e.message); }
  }
  function reanalyze(opt) { try { const a = OPCore.analyzeTemplate(tplBuf, tplFile.name, { sheet: tpl.sheet, ...opt }); setTpl({ ...a, file_name: tplFile.name }); } catch (e) { setErr(e.message); } }
  async function onWb([f]) {
    setErr(""); const buf = await f.arrayBuffer(); setWbFile(f);
    try { const a = OPCore.analyzeWaybillSample(buf, f.name); setWb({ headers: a.headers, map: a.map, courier: "" }); }
    catch (e) { const g = OPCore.readGrid(buf, f.name); setWb({ headers: (g.sheets[0].rows[0] || []).filter(Boolean), map: {}, courier: "" }); setErr(e.message); }
  }
  const setCol = (i, field) => setTpl(t => ({ ...t, cols: t.cols.map(c => c.col === i ? { ...c, field } : c) }));
  const missing = tpl ? NEED_FIELDS.filter(([k]) => !k.split("|").some(f => tpl.cols.some(c => c.field === f))).map(x => x[1]) : [];
  function testFile() {
    try { const b64 = tplBuf ? OPCore.cleanTemplate(tplBuf, tpl) : tpl.b64; const f = OPCore.makeTemplateFile({ name: (name || "도매처") + "_시험", order_tpl: { ...tpl, b64 } }, fakeRow()); saveBytes(f.filename, f.bytes); }
    catch (e) { alert(e.message); }
  }
  async function save() {
    if (!name.trim()) { alert("도매처 이름을 넣어 주세요"); return; }
    const builtinKeep = init && init.builtin && !tplBuf;
    if (!builtinKeep && !tpl) { alert("발주 양식 파일을 올려 주세요"); return; }
    if (!builtinKeep && missing.length && !confirm(`양식에 다음 칸이 연결되지 않았습니다: ${missing.join(", ")}\n그래도 저장할까요?`)) return;
    if (wb && !wb.map.w) { alert("송장 파일 샘플에서 '운송장번호' 열을 골라 주세요"); return; }
    setBusy(true);
    let order_tpl = init ? init.order_tpl : null;
    if (!builtinKeep) order_tpl = { file_name: tpl.file_name, book_type: tpl.book_type, sheet: tpl.sheet, header_row: tpl.header_row, start_row: tpl.start_row,
      cols: tpl.cols.map(({ col, header, field }) => ({ col, header, field })), b64: tplBuf ? OPCore.cleanTemplate(tplBuf, tpl) : tpl.b64 };
    const row = { store_id: store.id, key: init ? init.key : "s_" + Math.random().toString(36).slice(2, 8), name: name.trim(), site: site.trim() || null,
      builtin: !!builtinKeep, active: true, order_tpl, waybill_fmt: wb ? { map: wb.map, courier: wb.courier || "", headers: wb.headers } : null, updated_at: new Date().toISOString(),
      sort: init ? init.sort : 100 };
    const { error } = await sb.from("op_suppliers").upsert(row, { onConflict: "store_id,key" });
    setBusy(false); if (error) alert(error.message); else onSaved();
  }
  return html`<div className="card">
    <h3>${init ? `${init.name} 수정` : "도매처 추가"}</h3>
    <div className="grid2"><div className="field"><label>도매처 이름</label><input className="in" value=${name} onChange=${e => setName(e.target.value)} placeholder="예: 건강산" /></div>
      <div className="field"><label>사이트 (메모용)</label><input className="in" value=${site} onChange=${e => setSite(e.target.value)} placeholder="예: ggsan.com" /></div></div>

    <h4 className="sec">① 발주 양식 파일 ${init && init.builtin && !tplBuf ? html`<span className="badge b-green">전용 양식 사용 중 (검증됨)</span>` : html`<span className="req">필수</span>`}</h4>
    <p className="muted">도매처 사이트에서 받은 <b>대량 주문 양식</b>을 그대로 올려 주세요. 양식의 첫 데이터 줄부터 주문을 채워 같은 형식(${tpl ? tpl.book_type : "xls/xlsx/csv"})으로 만듭니다.
      예시 줄이나 지난 주문이 들어 있어도 저장할 때 모두 지우고 빈 양식만 보관합니다.</p>
    <${Drop} label=${init && (init.order_tpl || init.builtin) ? "양식 파일 바꾸기" : "발주 양식 파일 올리기"} onFiles=${onTpl} files=${tplFile ? [tplFile] : []} />
    ${tpl && html`<div>
      <div className="row" style=${{ marginBottom: 10 }}>
        ${tpl.sheets && tpl.sheets.length > 1 && html`<label className="muted">시트 <select className="in" value=${tpl.sheet} onChange=${e => reanalyze({ sheet: e.target.value, header_row: undefined })}>${tpl.sheets.map(n => html`<option key=${n}>${n}</option>`)}</select></label>`}
        <label className="muted">제목 줄 <input className="in" type="number" min="1" style=${{ width: 70 }} value=${tpl.header_row + 1} disabled=${!tplBuf} onChange=${e => reanalyze({ header_row: Math.max(0, +e.target.value - 1) })} />번째</label>
        <label className="muted">주문은 <input className="in" type="number" min="2" style=${{ width: 70 }} value=${tpl.start_row + 1} disabled=${!tplBuf} onChange=${e => reanalyze({ header_row: tpl.header_row, start_row: Math.max(tpl.header_row + 1, +e.target.value - 1) })} />번째 줄부터</label>
        <span className="sp"></span><button className="btn sm" onClick=${testFile}>가상 주문 1건으로 시험 파일 받기</button>
      </div>
      <div className="scroll"><table className="tbl"><thead><tr><th>양식의 열</th><th>채울 내용</th></tr></thead><tbody>
        ${tpl.cols.filter(c => c.header || c.field !== "blank").map(c => html`<tr key=${c.col}><td><span className="mono muted">${String.fromCharCode(65 + (c.col % 26))}</span> ${c.header || "(제목 없음)"}</td>
          <td><select className="in" value=${c.field} onChange=${e => setCol(c.col, e.target.value)}>${OPCore.ORDER_FIELDS.map(([k, l]) => html`<option key=${k} value=${k}>${l}</option>`)}</select></td></tr>`)}
      </tbody></table></div>
      ${missing.length > 0 ? html`<div className="err">연결 안 된 필수 칸: ${missing.join(", ")}</div>` : html`<div className="ok">필수 칸이 모두 연결되었습니다.</div>`}
    </div>`}

    <h4 className="sec">② 송장 파일 샘플 <span className="muted">선택</span></h4>
    <p className="muted">이 도매처가 오후에 주는 <b>송장 파일</b>을 하나 올리면, 송장 취합 때 이 형식을 알아보고 쿠팡 업로드 파일에 넣습니다. 열 이름만 저장하고 파일 내용은 저장하지 않습니다.
      (엠에스 · 77바이오 · 유픽 · 이지어드민 송장은 이미 알아봅니다.)</p>
    <${Drop} label="송장 파일 샘플 올리기" onFiles=${onWb} files=${wbFile ? [wbFile] : []} />
    ${wb && html`<div className="scroll"><table className="tbl"><thead><tr><th>필요한 값</th><th>송장 파일의 열</th></tr></thead><tbody>
      ${OPCore.WAYBILL_FIELDS.map(([k, l]) => html`<tr key=${k}><td>${l}</td><td><div className="row nowrap">
        <select className="in" value=${wb.map[k] || ""} onChange=${e => setWb(w => ({ ...w, map: { ...w.map, [k]: e.target.value || undefined } }))}>
          <option value="">(없음)</option>${wb.headers.map(h => html`<option key=${h} value=${h}>${h}</option>`)}</select>
        ${k === "c" && !wb.map.c && html`<select className="in" value=${wb.courier} onChange=${e => setWb(w => ({ ...w, courier: e.target.value }))}>
          <option value="">택배사 고정 안 함</option>${COURIERS.map(c => html`<option key=${c}>${c}</option>`)}</select>`}</div></td></tr>`)}
    </tbody></table></div>`}
    ${err && html`<div className="err">${err}</div>`}
    <div className="row" style=${{ marginTop: 14 }}><button className="btn pri" onClick=${save} disabled=${busy}>${busy ? "저장 중" : "저장"}</button><button className="btn ghost" onClick=${onCancel}>취소</button></div>
  </div>`;
}

function SupplierManager({ store, suppliers, products, reload, reloadProducts }) {
  const [edit, setEdit] = useState(null);   // null | "new" | supplier
  async function remove(s) {
    const n = products.filter(p => p.supplier === s.key).length;
    if (!confirm(`'${s.name}' 도매처를 삭제할까요?\n\n${n ? `상품 목록에서 이 도매처로 연결된 상품 ${n}개는 '미배정'이 되어, 발주 때 도매처를 다시 정하라고 나옵니다.` : "연결된 상품은 없습니다."}`)) return;
    const { error } = s.builtin ? await sb.from("op_suppliers").update({ active: false, updated_at: new Date().toISOString() }).eq("id", s.id)
      : await sb.from("op_suppliers").delete().eq("id", s.id);
    if (error) alert(error.message); else reload();
  }
  return html`<div>
    <div className="page-head"><div><h2>도매처 관리</h2><p className="muted">도매처를 추가하거나 뺍니다. 새 도매처는 그 도매처의 <b>발주 양식 파일</b>을 올리면 그 양식 그대로 발주 파일을 만듭니다.</p></div>
      ${edit === null && html`<button className="btn pri" onClick=${() => setEdit("new")}>+ 도매처 추가</button>`}</div>
    ${edit !== null && html`<${SupplierEditor} store=${store} init=${edit === "new" ? null : edit} onSaved=${() => { setEdit(null); reload(); }} onCancel=${() => setEdit(null)} />`}
    <div className="card"><div className="scroll"><table className="tbl">
      <thead><tr><th>도매처</th><th>발주 양식</th><th>송장 파일</th><th>연결된 상품</th><th></th></tr></thead>
      <tbody>${suppliers.map(s => html`<tr key=${s.key}>
        <td><${SupBadge} k=${s.key} />${s.site ? html`<div className="muted">${s.site}</div>` : ""}</td>
        <td>${s.builtin ? html`<span className="badge b-green">전용 양식 (검증됨)</span>` : s.order_tpl ? html`<div>${s.order_tpl.file_name}</div>
            <div className="muted">${s.order_tpl.book_type} · ${s.order_tpl.start_row + 1}번째 줄부터 · ${s.order_tpl.cols.filter(c => c.field !== "blank").map(c => FIELD_LABEL[c.field]).join(", ")}</div>` : html`<span className="badge b-red">양식 없음</span>`}</td>
        <td>${s.waybill_fmt ? html`<span className="badge b-blue">샘플 등록됨</span><div className="muted">송장번호 열: ${s.waybill_fmt.map.w}</div>` : s.builtin ? html`<span className="muted">자동으로 알아봄</span>` : html`<span className="muted">없음 — 화면에서 직접 입력 또는 csv</span>`}</td>
        <td>${products.filter(p => p.supplier === s.key).length}개</td>
        <td className="nowrap"><button className="btn sm" onClick=${() => setEdit(s)}>수정</button> <button className="btn sm ghost" onClick=${() => remove(s)}>삭제</button></td>
      </tr>`)}
      ${!suppliers.length && html`<tr><td colSpan="5" className="empty">도매처가 없습니다. '+ 도매처 추가'로 넣어 주세요.</td></tr>`}</tbody>
    </table></div></div>
  </div>`;
}
