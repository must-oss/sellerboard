// 주문처리 핵심 로직 — 파일 읽기, 발주처 배정, 발주 파일 생성, 송장 매칭, 쿠팡 업로드 파일 생성.
// 화면과 분리되어 있어 브라우저(window.OPCore)와 Node(테스트)에서 똑같이 돈다.
// 주문 파일은 이 코드 안에서만 읽고, 서버로 보내지 않는다.
(function (root) {
  const X = root.XLSX || (typeof require !== "undefined" ? require("xlsx") : null);

  // ───────── 공통 ─────────
  const str = v => (v === null || v === undefined) ? "" : (typeof v === "number" ? (Number.isInteger(v) ? String(v) : String(v)) : String(v)).trim();
  const normSpace = s => str(s).replace(/\s+/g, " ").trim();
  const normName = s => str(s).replace(/[^가-힣A-Za-z]/g, "").toLowerCase();
  const digits = s => str(s).replace(/\D/g, "");
  const ymd = (d = new Date()) => { const p = n => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };

  const SUPPLIERS = {
    ms:    { label: "엠에스",   site: "msgood4u.com" },
    bio77: { label: "77바이오", site: "77bio" },
    upick: { label: "유픽",     site: "upickb2b.com" },
    skip:  { label: "발주 안 함", site: "" },
  };

  const COURIER = { "CJ대한통운": "CJ 대한통운", "대한통운": "CJ 대한통운", "CJ": "CJ 대한통운", "한진": "한진택배", "한진택배": "한진택배",
    "로젠": "로젠택배", "로젠택배": "로젠택배", "롯데": "롯데택배", "롯데택배": "롯데택배", "우체국": "우체국택배", "우체국택배": "우체국택배" };
  const normCourier = s => { const t = str(s); return COURIER[t.replace(/\s/g, "")] || t; };

  // ───────── 파일 → 표(문자열 2차원 배열) ─────────
  function decodeText(buf) {
    const u8 = new Uint8Array(buf);
    let t = new TextDecoder("utf-8").decode(u8);
    if ((t.match(/�/g) || []).length > 3) { try { t = new TextDecoder("euc-kr").decode(u8); } catch (e) {} }
    return t.replace(/^﻿/, "");
  }
  const unesc = s => s.replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).replace(/&amp;/g, "&");
  function htmlRows(t) {
    const rows = [];
    for (const tr of t.match(/<tr[\s\S]*?<\/tr>/gi) || []) {
      const cells = (tr.match(/<t[dh][^>]*>[\s\S]*?<\/t[dh]>/gi) || []).map(c => unesc(c.replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim());
      if (cells.length) rows.push(cells);
    }
    return rows;
  }
  function csvRows(t) {
    const rows = []; let row = [], cur = "", q = false;
    for (let i = 0; i < t.length; i++) {
      const c = t[i];
      if (q) { if (c === '"') { if (t[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
      else if (c === '"') q = true;
      else if (c === ",") { row.push(cur.trim()); cur = ""; }
      else if (c === "\n" || c === "\r") { if (c === "\r" && t[i + 1] === "\n") i++; row.push(cur.trim()); rows.push(row); row = []; cur = ""; }
      else cur += c;
    }
    if (cur || row.length) { row.push(cur.trim()); rows.push(row); }
    return rows.filter(r => r.some(v => v !== ""));
  }
  // 파일 종류를 내용으로 판별: OLE xls / xlsx / HTML로 된 xls / csv
  function readGrid(buf, name = "") {
    const u8 = new Uint8Array(buf);
    if (u8[0] === 0xD0 && u8[1] === 0xCF || u8[0] === 0x50 && u8[1] === 0x4B) {
      const wb = X.read(u8, { type: "array", cellDates: false });
      return { kind: u8[0] === 0x50 ? "xlsx" : "xls", sheets: wb.SheetNames.map(n => ({ name: n,
        rows: X.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: "" }).map(r => r.map(str)) })) };
    }
    const t = decodeText(buf);
    if (/^\s*</.test(t)) return { kind: "html", sheets: [{ name: "html", rows: htmlRows(t) }] };
    const m = t.match(/```(?:csv)?\n([\s\S]*?)```/);   // 발주처 세션 문서(md 안 csv 블록)
    return { kind: "csv", sheets: [{ name: "csv", rows: csvRows(m ? m[1] : t) }] };
  }
  // 헤더 행을 '필수 열 이름'으로 찾아 객체 배열로
  function toObjects(rows, mustHave) {
    const hi = rows.findIndex(r => mustHave.every(h => r.includes(h)));
    if (hi < 0) return null;
    const head = rows[hi].map(str);
    return { header: head, rows: rows.slice(hi + 1).filter(r => r.some(v => str(v) !== "")).map(r => {
      // 엠에스 발주리스트처럼 데이터 줄이 헤더보다 칸이 많으면(중간에 금액 칸이 하나 더) 뒤쪽 5개 열은 오른쪽 끝에 맞춘다
      const extra = Math.max(0, r.length - head.length);
      return Object.fromEntries(head.map((h, i) => [h, str(r[extra && i >= head.length - 5 ? i + extra : i])]));
    }) };
  }

  // ───────── 쿠팡 주문목록 (DeliveryList) ─────────
  const DL_NEED = ["주문번호", "등록상품명", "수취인이름"];
  function readDeliveryList(buf, name) {
    const g = readGrid(buf, name);
    for (const s of g.sheets) { const o = toObjects(s.rows, DL_NEED); if (o) return o; }
    throw new Error("쿠팡 주문목록(DeliveryList) 형식이 아닙니다. '주문번호·등록상품명·수취인이름' 열을 찾지 못했습니다.");
  }
  const optCount = opt => { const m = str(opt).match(/(\d+)\s*개/); return m ? +m[1] : 1; };
  const orderQty = r => optCount(r["등록옵션명"]) * (parseInt(r["구매수(수량)"], 10) || 1);

  // ───────── 모듈 A: 발주처 배정 ─────────
  // products: [{coupang_name, supplier, code, order_name, note}]
  function assignOrders(orders, products, manualExclude = new Set(), activeKeys = null) {
    const map = new Map(products.map(p => [normSpace(p.coupang_name), p]));
    return orders.map((r, i) => {
      const p = map.get(normSpace(r["등록상품명"]));
      let name = r["수취인이름"], nameFixed = false;
      if (/\d/.test(name) && r["구매자"]) { name = r["구매자"]; nameFixed = true; }   // 수취인이름 칸에 주소가 들어온 경우
      const base = { i, order: r, orderId: r["주문번호"], product: r["등록상품명"], option: r["등록옵션명"], qty: orderQty(r), name, nameFixed };
      if (manualExclude.has(r["주문번호"])) return { ...base, status: "manual", supplier: p && p.supplier, p };
      if (!p) return { ...base, status: "unassigned" };
      if (activeKeys && p.supplier !== "skip" && !activeKeys.has(p.supplier)) return { ...base, status: "unassigned", reason: "도매처가 삭제됨" };
      if (p.supplier === "skip") return { ...base, status: "skip", supplier: "skip", p };
      return { ...base, status: "ok", supplier: p.supplier, p };
    });
  }

  // 77바이오 주소 나누기: 도로명+건물번호(또는 지번) / 나머지
  function splitAddress(addr) {
    const a = normSpace(addr);
    const paren = (a.match(/\(\s*([^()]*)\s*\)\s*$/) || [])[0] || "";
    let m = a.match(/^(.*?\S(?:로|길)\s?\d+(?:-\d+)?(?:번길\s?\d+(?:-\d+)?)?)(?=\s|$|,)\s*,?\s*(.*)$/);
    let check = false, base, rest;
    if (m) { base = m[1]; rest = m[2]; }
    else {
      m = a.match(/^(.*?\S(?:동|리|가)\s?(?:산\s?)?\d+(?:-\d+)?)(?=\s|$|,)\s*,?\s*(.*)$/);
      if (m) { base = m[1]; rest = m[2]; } else { base = a; rest = ""; check = true; }
    }
    // 쿠팡 주소에 주소가 한 번 더 붙은 경우(예: '… 월랑로8길 14-1 제주특별자치도 제주시 월랑로8길14-1 ( 노형동 )')
    const words = rest.split(" "), ri = words.findIndex(w => /[가-힣\d](?:로|길)\d/.test(w) || (/(?:로|길)$/.test(w) && base.includes(w)));
    if (ri >= 0) {
      const baseWords = new Set(base.split(" "));
      const before = words.slice(0, ri).filter(w => !baseWords.has(w) && !/^(?:서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충북|충남|전북|전남|경북|경남|제주)/.test(w) && !/[시군구]$/.test(w));
      let tok = words[ri], after = words.slice(ri + 1);
      if (!/\d/.test(tok)) { tok = tok + (after[0] || ""); after = after.slice(1); }   // '월랑로8길 14-1' 처럼 띄어 쓴 경우
      let tail = tok.replace(/^.*(?:로|길)\d+(?:-\d+)?/, "");
      const pre = before.join("").replace(/\s/g, "");
      if (pre && tail.startsWith(pre)) tail = tail.slice(pre.length);
      rest = [before.join(" "), tail, after.join(" ")].filter(Boolean).join(" ");
      check = true;
    }
    if (!rest.trim()) { rest = paren || "-"; check = true; }
    return { base: base.trim(), rest: rest.trim(), check };
  }

  // 발주처별 행 만들기
  function buildSupplierRows(assigned, supplier, opts = {}) {
    const list = assigned.filter(a => a.status === "ok" && a.supplier === supplier);
    if (supplier === "ms") {   // 상품별로 묶고, 묶음 안에서 수량 1 먼저
      const order = opts.productOrder || [...new Set(list.map(a => a.p.code))];   // 상품 목록 순서대로 묶음
      list.sort((x, y) => order.indexOf(x.p.code) - order.indexOf(y.p.code) || (x.qty > 1) - (y.qty > 1) || x.i - y.i);
    }
    return list.map((a, k) => {
      const r = a.order;
      const common = { a, seq: k + 1, name: a.name, phone: r["수취인전화번호"], zip: str(r["우편번호"]).padStart(5, "0"), addr: normSpace(r["수취인 주소"]),
        msg: r["배송메세지"], code: a.p.code, pname: a.p.order_name, qty: a.qty };
      const ov = opts.addrOverride && opts.addrOverride[a.orderId], sp = ov || splitAddress(r["수취인 주소"]);
      return { ...common, addr1: sp.base, addr2: sp.rest, addrCheck: !!sp.check && !ov, needAddr2: supplier === "bio77" || !!opts.needAddr2,
        orderId: a.orderId, buyer: r["구매자"] };
    });
  }

  // ───────── 발주 파일 쓰기 ─────────
  const MS_HEAD = ["SEQ", "주문자", "우편번호", "주소", "연락처1", "연락처2", "배송메세지", "상품코드", "상품명", "수량", "옵션1", "옵션1수량", "옵션2", "옵션2수량", "묶음배송", "원장주문번호"];
  const MS_GUIDE = ["1. 필수 입력 항목입니다.\n\n* 입력예시 :\n1", "1. 필수 입력 항목입니다.\n\n2. 주문자와 받는 사람이 틀릴 경우 주문자명(받는사람명) 으로 입력해 주세요.\n\n* 입력예시 :\n홍길동 또는 홍길동(홍길순)", "1. 선택 입력 항목입니다.\n\n* 입력예시 :\n13494", "1. 필수 입력 항목입니다.\n\n* 입력예시 :\n경기 성남시 분당구 판교역로 235 (삼평동, 에이치스퀘어 엔동)", "1. 필수 입력 항목입니다.\n\n2. 전화번호에 '-'를 포함해서 입력해 주세요.\n\n* 입력예시 :\n051-0000-0000", "1. 선택 입력 항목입니다.\n\n2. 전화번호에 '-'를 포함해서 입력해 주세요.\n\n* 입력예시 :\n010-0000-0000", "1. 선택 입력 항목입니다.\n\n* 입력예시 :\n빠른배송바랍니다.", "1. 필수 입력 항목입니다.\n\n* 입력예시 :\n5091", "1. 선택 입력 항목입니다.\n\n* 입력예시 :\n스킨촉촉 히알루론산 비타민30캡슐", "1. 필수 입력 항목입니다.\n\n* 입력예시 :\n2", "1. 선택 입력 항목입니다.\n\n2. 다중옵션일 경우 '|'로 구분해서 입력해 주세요.\n\n* 입력예시 :\n블랙\n* 다중옵션입력예시 :\n블랙|레드", "1. 선택 입력 항목입니다.\n   단, 옵션1이 있을 경우 필수입니다.\n\n2. 다중옵션일 경우 '|'로 구분해서 입력해 주세요.\n\n3. 입력형태는 숫자입니다.\n\n* 입력예시 :\n0\n* 다중옵션입력예시 :\n0|1", "1. 선택 입력 항목입니다.\n\n2. 다중옵션일 경우 '|'로 구분해서 입력해 주세요.\n\n* 입력예시 :\n123\n* 다중옵션입력예시 :\n123|855", "1. 선택 입력 항목입니다.\n   단, 옵션2이 있을 경우 필수입니다.\n\n2. 다중옵션일 경우 '|'로 구분해서 입력해 주세요.\n\n3. 입력형태는 숫자입니다.\n\n* 입력예시 :\n0\n* 다중옵션입력예시 :\n0|1", "1. 선택 입력 항목입니다.\n\n2. 주문자 및 주소가 동일시 묶음배송으로 처리됩니다.\n\n묶음배송일 경우 : Y입력\n아닐 경우 : 공백\n\n* 입력예시 :\nY", "1. 선택 입력 항목입니다.\n\n* 입력예시 : \n1638519475069"];
  const BIO_HEAD = ["상품코드", "옵션", "수량", "받는사람 이름", "받는사람 연락처 1", "받는사람 연락처 2", "우편번호", "주소", "나머지 주소", "배송 메시지", "주문관리 메모"];
  const BIO_TOP = [["[77BIO] 엑셀 주문서"], BIO_HEAD, ["[필수]", "[조건부 필수]", "[필수]", "[필수]", "[필수]", "[선택]", "[필수]", "[필수]", "[필수]", "[선택]", "[선택]"],
    ["77bio 상품코드를 입력 해주세요\n\n*입력예시 : 1000000013", "옵션이 있는 경우 필수 입력\n\n*입력예시 : 종류|비타민 C형", "주문 수량을 숫자로 입력해 주세요\n\n*입력예시 : 3", "받는사람(수취인) 이름을 정확하게 입력해 주세요\n\n*입력예시 : 홍길동", "받는사람(수취인)의 전화번호를 입력해 주세요\n\n전화번호에 \" -  \"를 포함하여 입력해 주세요\n\n*입력예시 : 010-1234-5678", "받는사람(수취인)의 전화번호를 입력해 주세요\n\n전화번호에 \" -  \"를 포함하여 입력해 주세요\n\n*입력예시 : 010-1234-5678", "잘못된 우편번호로 인해 오배송이 발생할 수 있으니 정확히 입력해 주세요 \n\n*입력예시 : 46334", "잘못된 주소로 인해 오배송이 발생 할 수 있으니 정확히 입력해 주세요\n\n[묶음배송안내]\n\"받는사람 이름 + 받는사람 연락처1 + 받는사람 연락처2+주소\"가 일치할 경우 엑셀 위치에 상관 없이 묶음 배송 처리 됩니다.\n\n*입력예시 : 부산광역시 금정구 삼어로 224, 1층", "건물명, 동/호수 등 나머지 주소를 상세히 입력해 주세요.", "배송시 받는사람 요청 사항을 입력해 주세요\n\n*입력예시 : 문앞", "판매자 내부 관리용으로 주문 특이사항 메모가 가능합니다\n\n*입력예시 : 네이버 판매"],
    ["1-5행(예시행)을 그대로 두신 채 해당 라인 아래에 순서대로 입력해 주세요."]];
  const UPICK_HEAD = ["주문 그룹 번호", "상품코드", "판매처상품명", "주문수량", "수령자명", "전화번호", "우편번호", "전체주소", "배송메시지", "판매플랫폼", "플랫폼 주문번호"];

  // 셀 만들기: 문자열은 텍스트 서식(@)으로, 숫자는 숫자로
  const S = v => ({ t: "s", v: str(v), z: "@" });
  const N = v => (v === "" || v === null || isNaN(+v)) ? S(v) : { t: "n", v: +v };
  function sheetFrom(rows, widths) {
    const ws = {}; let maxC = 0;
    rows.forEach((r, ri) => r.forEach((c, ci) => { if (c === undefined || c === null) return; ws[X.utils.encode_cell({ r: ri, c: ci })] = typeof c === "object" ? c : S(c); maxC = Math.max(maxC, ci); }));
    ws["!ref"] = X.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: Math.max(rows.length - 1, 0), c: maxC } });
    if (widths) ws["!cols"] = widths.map(w => ({ wch: w }));
    return ws;
  }
  function bookOf(name, ws) { const wb = X.utils.book_new(); X.utils.book_append_sheet(wb, ws, name); return wb; }

  // 결과: { filename, bytes(Uint8Array), rows }
  function makeSupplierFile(supplier, rows, date = new Date()) {
    const d = ymd(date), d8 = d.replace(/-/g, "");
    if (supplier === "ms") {
      const data = [MS_HEAD.map(S), MS_GUIDE.map(S), ...rows.map(x => [N(x.seq), S(x.name), S(x.zip), S(x.addr), S(x.phone), S(""), S(x.msg), N(x.code), S(x.pname), N(x.qty)])];
      const wb = bookOf("대량주문양식", sheetFrom(data, [6, 12, 9, 50, 16, 14, 24, 10, 36, 6, 8, 8, 8, 8, 8, 14]));
      return { filename: `대량주문양식_엠에스_${d}.xls`, bytes: new Uint8Array(X.write(wb, { type: "array", bookType: "biff8" })) };
    }
    if (supplier === "bio77") {
      const data = [...BIO_TOP.map(r => r.map(S)), ...rows.map(x => [S(x.code), S(""), S(x.qty), S(x.name), S(x.phone), S(""), S(x.zip), S(x.addr1), S(x.addr2), S(x.msg), S("")])];
      const ws = sheetFrom(data, [14, 10, 6, 12, 16, 14, 9, 40, 30, 24, 14]);
      ws["!merges"] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 10 } }, { s: { r: 4, c: 0 }, e: { r: 4, c: 10 } }];
      return { filename: `77BIO_ORDER_LIST_${d8}.xlsx`, bytes: new Uint8Array(X.write(bookOf("Sheet1", ws), { type: "array", bookType: "xlsx" })) };
    }
    if (supplier === "upick") {
      const data = [UPICK_HEAD.map(S), ...rows.map(x => [S(`${d8}-${x.seq}`), S(x.code), S(x.pname), S(x.qty), S(x.name), S(x.phone), S(x.zip), S(x.addr), S(x.msg), S(""), S("")])];
      return { filename: `유픽_대량주문_${d8}.xlsx`, bytes: new Uint8Array(X.write(bookOf("bulk_orders", sheetFrom(data, [14, 12, 30, 8, 12, 16, 9, 50, 24, 10, 14])), { type: "array", bookType: "xlsx" })) };
    }
    throw new Error("알 수 없는 발주처: " + supplier);
  }

  // ───────── 도매처 양식 파일 (도매처 관리에서 첨부) ─────────
  const ORDER_FIELDS = [["blank", "(비워 둠)"], ["seq", "순번 1, 2, 3…"], ["group", "날짜-순번 (20261211-1)"], ["name", "받는 분 이름"], ["phone", "받는 분 전화"],
    ["zip", "우편번호"], ["addr", "전체 주소"], ["addr1", "주소 (도로명+번지)"], ["addr2", "나머지 주소 (동·호수)"], ["msg", "배송 메시지"], ["code", "도매처 상품코드"],
    ["pname", "도매처 상품명"], ["qty", "수량"], ["orderId", "쿠팡 주문번호"], ["buyer", "구매자 이름"], ["date", "오늘 날짜"]];
  const WAYBILL_FIELDS = [["w", "운송장번호 (필수)"], ["n", "받는 분 이름"], ["t", "받는 분 전화"], ["c", "택배사"], ["q", "수량"], ["p", "상품명"], ["no", "쿠팡 주문번호"]];
  function autoOrderField(h, hasAddr2) {
    h = str(h).replace(/\s/g, "");
    if (!h) return "blank";
    if (/그룹/.test(h)) return "group";
    if (/우편/.test(h)) return "zip";
    if (/나머지|상세주소/.test(h)) return "addr2";
    if (/주소/.test(h)) return hasAddr2 ? "addr1" : "addr";
    if (/(연락처|전화|휴대폰|핸드폰).*2$/.test(h)) return "blank";
    if (/연락처|전화|휴대폰|핸드폰/.test(h)) return "phone";
    if (/메시지|메세지|요청/.test(h)) return "msg";
    if (/상품코드|품번|^코드$/.test(h)) return "code";
    if (/상품명/.test(h)) return "pname";
    if (/주문번호|메모|옵션|묶음/.test(h)) return "blank";
    if (/수량/.test(h)) return "qty";
    if (/^(SEQ|NO|순번|번호)$/i.test(h)) return "seq";
    if (/수령|받는|수취|주문자|이름|고객명|성명/.test(h)) return "name";
    return "blank";
  }
  function autoWaybillField(h) {
    h = str(h).replace(/\s/g, "");
    if (/송장|운송장/.test(h) && !/택배/.test(h)) return "w";
    if (/택배/.test(h)) return "c";
    if (/주문번호/.test(h) && /쿠팡|마켓|플랫폼/.test(h)) return "no";
    if (/(전화|연락처|휴대폰|핸드폰)/.test(h) && !/2$/.test(h)) return "t";
    if (/수량/.test(h)) return "q";
    if (/상품명|상품정보/.test(h)) return "p";
    if (/주소|우편|메시지|메세지|요청/.test(h)) return "";   // '수령자주소'가 이름으로 잡히지 않게
    if (/수령|받는|수취|주문자명|이름|고객명|^이남$/.test(h)) return "n";
    return "";
  }
  const isGuideRow = r => r.some(v => /\[필수\]|\[선택\]|입력예시|예시행|입력\s*해\s*주세요|필수\s*입력/.test(str(v)));
  // 발주 양식 파일 분석: 헤더 줄·첫 데이터 줄·열 배치를 추측 (사용자가 화면에서 고칠 수 있음)
  function analyzeTemplate(buf, name, opt = {}) {
    const g = readGrid(buf, name);
    if (g.kind === "html") throw new Error("HTML로 된 엑셀은 양식으로 쓸 수 없습니다. 엑셀에서 열어 .xlsx 로 저장한 뒤 올려 주세요.");
    const pick = g.sheets.map((s, si) => {
      let best = { score: -1 };
      s.rows.slice(0, 15).forEach((r, ri) => {
        if (isGuideRow(r)) return;   // 안내 문구 줄은 헤더가 아님
        const sc = r.filter(h => str(h).length <= 20 && autoOrderField(h, false) !== "blank").length; if (sc > best.score) best = { score: sc, ri }; });
      return { si, ...best };
    }).sort((a, b) => b.score - a.score)[0];
    if (opt.sheet != null) { const si = g.sheets.findIndex(s => s.name === opt.sheet); if (si >= 0) { pick.si = si; } }
    if (opt.header_row != null) pick.ri = opt.header_row;
    const sheet = g.sheets[pick.si], header = sheet.rows[pick.ri] || [];
    let start = pick.ri + 1; while (sheet.rows[start] && isGuideRow(sheet.rows[start])) start++;
    if (opt.start_row != null && opt.start_row > pick.ri) start = opt.start_row;
    const hasAddr2 = header.some(h => autoOrderField(h, true) === "addr2");
    return { book_type: g.kind, sheet: sheet.name, sheets: g.sheets.map(s => s.name), header_row: pick.ri, start_row: start,
      headers: header.map(str), cols: header.map((h, i) => ({ col: i, header: str(h), field: autoOrderField(h, hasAddr2) })),
      sample_rows: Math.max(0, sheet.rows.length - start) };
  }
  function analyzeWaybillSample(buf, name) {
    const g = readGrid(buf, name);
    let best = null;
    g.sheets.forEach(s => s.rows.slice(0, 10).forEach((r, ri) => {
      const m = {}; r.forEach(h => { const f = autoWaybillField(h); if (f && !m[f]) m[f] = str(h); });
      const sc = Object.keys(m).length + (m.w ? 5 : 0); if (!best || sc > best.sc) best = { sc, headers: r.map(str).filter(Boolean), map: m };
    }));
    if (!best || !best.map.w) throw new Error("송장번호 열을 찾지 못했습니다. 아래에서 직접 골라 주세요.");
    return best;
  }
  const b64ToU8 = b => typeof atob === "function" ? Uint8Array.from(atob(b), c => c.charCodeAt(0)) : new Uint8Array(Buffer.from(b, "base64"));
  const u8ToB64 = u8 => { if (typeof btoa !== "function") return Buffer.from(u8).toString("base64"); let s = ""; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
  function fieldValue(f, x, d8) {
    switch (f) {
      case "seq": return x.seq; case "group": return `${d8}-${x.seq}`; case "name": return x.name; case "phone": return x.phone; case "zip": return x.zip;
      case "addr": return x.addr; case "addr1": return x.addr1; case "addr2": return x.addr2; case "msg": return x.msg; case "code": return x.code;
      case "pname": return x.pname; case "qty": return x.qty; case "orderId": return x.orderId; case "buyer": return x.buyer; case "date": return d8;
      default: return "";
    }
  }
  // 양식 저장 전: 첫 데이터 줄 아래(예시·지난 주문)를 모두 지운 빈 양식으로 만든다 → 고객 정보가 서버에 남지 않게
  function cleanTemplate(buf, t) {
    const wb = X.read(new Uint8Array(buf), { type: "array" });
    const ws = wb.Sheets[wb.SheetNames.includes(t.sheet) ? t.sheet : wb.SheetNames[0]];
    const rg = X.utils.decode_range(ws["!ref"] || "A1");
    for (let r = t.start_row; r <= rg.e.r; r++) for (let c = rg.s.c; c <= rg.e.c; c++) delete ws[X.utils.encode_cell({ r, c })];
    ws["!merges"] = (ws["!merges"] || []).filter(m => m.e.r < t.start_row);
    ws["!ref"] = X.utils.encode_range({ s: rg.s, e: { r: Math.max(t.start_row - 1, 0), c: rg.e.c } });
    // 다른 시트에 남은 데이터도 지운다(양식 시트만 남김)
    wb.SheetNames.filter(n => wb.Sheets[n] !== ws).forEach(n => { delete wb.Sheets[n]; });
    wb.SheetNames = wb.SheetNames.filter(n => wb.Sheets[n]);
    const bt = t.book_type === "xls" ? "biff8" : t.book_type === "csv" ? "csv" : "xlsx";
    const out = bt === "csv" ? new TextEncoder().encode(X.utils.sheet_to_csv(ws)) : new Uint8Array(X.write(wb, { type: "array", bookType: bt }));
    return u8ToB64(out);
  }
  function makeTemplateFile(sup, rows, date = new Date()) {
    const t = sup.order_tpl; if (!t || !t.b64) throw new Error(sup.name + ": 발주 양식 파일이 없습니다. 도매처 관리에서 양식을 올려 주세요.");
    const d8 = ymd(date).replace(/-/g, "");
    const wb = X.read(b64ToU8(t.b64), { type: "array" });
    const sn = wb.SheetNames.includes(t.sheet) ? t.sheet : wb.SheetNames[0], ws = wb.Sheets[sn];
    const rg = X.utils.decode_range(ws["!ref"] || "A1");
    for (let r = t.start_row; r <= rg.e.r; r++) for (let c = rg.s.c; c <= rg.e.c; c++) delete ws[X.utils.encode_cell({ r, c })];
    ws["!merges"] = (ws["!merges"] || []).filter(m => m.e.r < t.start_row);
    let maxC = rg.e.c;
    rows.forEach((x, k) => t.cols.forEach(({ col, field }) => {
      if (!field || field === "blank") return;
      const v = fieldValue(field, x, d8); maxC = Math.max(maxC, col);
      ws[X.utils.encode_cell({ r: t.start_row + k, c: col })] = (field === "seq" || field === "qty") ? N(v) : S(v);
    }));
    ws["!ref"] = X.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: Math.max(t.start_row + rows.length - 1, t.start_row - 1, 0), c: maxC } });
    const ext = t.book_type === "xls" ? "xls" : t.book_type === "csv" ? "csv" : "xlsx";
    const safe = sup.name.replace(/[\\/:*?"<>|]/g, "");
    if (ext === "csv") {
      const csv = X.utils.sheet_to_csv(ws);
      return { filename: `${safe}_발주_${d8}.csv`, bytes: new TextEncoder().encode("\uFEFF" + csv) };
    }
    return { filename: `${safe}_발주_${d8}.${ext}`, bytes: new Uint8Array(X.write(wb, { type: "array", bookType: ext === "xls" ? "biff8" : "xlsx" })) };
  }

  // 3.8 검증
  function verifyOrders(assigned, bySupplier) {
    const checks = [];
    const cnt = s => assigned.filter(a => a.status === s).length;
    const okSum = Object.values(bySupplier).reduce((n, r) => n + r.length, 0);
    const total = assigned.length;
    checks.push({ ok: okSum + cnt("skip") + cnt("manual") + cnt("unassigned") === total, label: `건수 맞음: 전체 ${total} = 발주 ${okSum} + 발주 안 함 ${cnt("skip")} + 직접 뺌 ${cnt("manual")} + 미배정 ${cnt("unassigned")}` });
    const ids = Object.values(bySupplier).flat().map(x => x.a.orderId + "|" + x.a.i);
    checks.push({ ok: new Set(ids).size === ids.length, label: "같은 주문이 두 발주처에 들어가지 않음" });
    const want = assigned.filter(a => a.status === "ok").reduce((n, a) => n + a.qty, 0), got = Object.values(bySupplier).flat().reduce((n, x) => n + x.qty, 0);
    checks.push({ ok: want === got, label: `수량 합계 ${got}개 = 옵션 '○개' × 구매수 합계 ${want}개` });
    const empty = Object.entries(bySupplier).flatMap(([s, rows]) => rows.filter(x => !x.name || !x.phone || !x.zip || !(x.needAddr2 ? x.addr1 && x.addr2 : x.addr)).map(x => x.name || x.a.orderId));
    checks.push({ ok: empty.length === 0, label: empty.length ? `필수 칸 빈 주문: ${empty.join(", ")}` : "필수 칸(이름·우편번호·주소·연락처) 모두 채워짐" });
    const seqOk = Object.values(bySupplier).every(rows => rows.every((x, k) => x.seq === k + 1));
    checks.push({ ok: seqOk, label: "SEQ · 주문 그룹 번호가 1부터 빠짐없이 이어짐" });
    const srcRows = assigned.filter(a => a.status === "ok").map(a => a.name + "|" + digits(a.order["수취인전화번호"])).sort().join();
    const outRows = Object.values(bySupplier).flat().map(x => x.name + "|" + digits(x.phone)).sort().join();
    checks.push({ ok: srcRows === outRows, label: "발주 파일의 이름·연락처 목록 = 쿠팡 원본에서 고른 주문" });
    return checks;
  }

  // ───────── 모듈 B: 송장 파일 읽기 ─────────
  // 표준 행: {no, n, t, t2, q, c, w, p, src, kind}
  const WAYBILL_FORMATS = [
    { kind: "유픽 결과파일", need: ["수령자명", "운송장번호"], map: r => ({ no: r["플랫폼 주문번호"], n: r["수령자명"], t: r["전화번호"], q: r["주문수량"], c: r["택배사"], w: r["운송장번호"], p: r["판매처상품명"] }) },
    { kind: "유픽 주문목록(csv)", need: ["수령인", "연락처", "운송장번호"], map: r => ({ no: "", n: r["수령인"], t: r["연락처"], q: (str(r["수량"]).match(/\d+/) || [""])[0], c: r["택배사"], w: r["운송장번호"], p: r["상품명"] }) },
    { kind: "유픽 발주서(xlsx)", need: ["수령인", "송장번호"], map: r => ({ no: r["주문번호(판매자마켓)"], n: r["수령인"], t: r["수령인 핸드폰"] || r["수령인 전화번호"], t2: r["수령인 전화번호"], q: r["수량"], c: r["택배회사"], w: r["송장번호"], p: r["주문상품명"] }) },
    { kind: "77바이오 송장", need: ["수취인", "수취인 핸드폰번호", "송장번호"], map: r => ({ no: "", n: r["수취인"], t: r["수취인 핸드폰번호"], q: "", c: r["택배사"], w: r["송장번호"], p: r["상품정보(상품명)"] || r["상품코드"] }) },
    // 77바이오 사이트 주문목록 다운로드: 전화는 뒤 4자리만 있음 → 이름 + 뒤 4자리로 맞춘다
    { kind: "77바이오 주문목록", need: ["수취인", "연락처뒤4자리", "송장번호"], map: r => ({ no: "", n: r["수취인"], t: "", t4: r["연락처뒤4자리"], q: r["수량"], c: r["택배사"], w: r["송장번호"], p: r["상품명"] }) },
    { kind: "엠에스 발주리스트", need: ["주문자명", "연락처-1", "송장번호"], map: r => ({ no: "", n: r["주문자명"], t: r["연락처-1"], t2: r["연락처-2"], q: r["수량"], c: r["택배사"], w: r["송장번호"], p: r["상품명"] }) },
    { kind: "이지어드민", need: ["수령자전화", "송장번호"], map: (r, h) => { const nc = h.includes("수령자이름") ? "수령자이름" : h.includes("이남") ? "이남" : h[h.indexOf("수령자전화") - 1];
        return { no: "", n: r[nc], t: r["수령자전화"], t2: r["수령자휴대폰"], q: r["상품수량"], c: r["택배사"], w: r["송장번호"], p: r["상품명"] }; } },
    { kind: "직접 정리한 송장(csv)", need: ["쿠팡주문번호", "운송장번호"], map: r => ({ no: r["쿠팡주문번호"], n: r["수취인이름"], t: r["수취인전화번호"], q: r["수량"], c: r["택배사"], w: r["운송장번호"], p: r["상품"] }) },
  ];
  // 도매처 관리에서 저장한 송장 열 배치 → 읽기 규칙
  function customWaybillFormats(suppliers) {
    return (suppliers || []).filter(s => s.waybill_fmt && s.waybill_fmt.map && s.waybill_fmt.map.w).map(s => {
      const m = s.waybill_fmt.map;
      return { kind: s.name + " 송장", need: Object.values(m).filter(Boolean),
        map: r => ({ no: m.no ? r[m.no] : "", n: m.n ? r[m.n] : "", t: m.t ? r[m.t] : "", q: m.q ? r[m.q] : "", c: m.c ? r[m.c] : (s.waybill_fmt.courier || ""), w: r[m.w], p: m.p ? r[m.p] : "" }) };
    });
  }
  function readWaybills(buf, name, suppliers) {
    const g = readGrid(buf, name);
    for (const s of g.sheets) for (const f of [...customWaybillFormats(suppliers), ...WAYBILL_FORMATS]) {
      const o = toObjects(s.rows, f.need); if (!o) continue;
      const rows = o.rows.map(r => f.map(r, o.header)).map(r => ({ ...r, src: name, kind: f.kind, nn: normName(r.n), tt: digits(r.t), tt2: digits(r.t2), t4: (d4 => d4 ? d4.slice(-4).padStart(4, "0") : "")(digits(r.t4)), c: normCourier(r.c),
        w: digits(str(r.w).split(".")[0]), no: digits(r.no) })).filter(r => r.w && !/미발급/.test(r.w));
      return { kind: f.kind, rows, total: o.rows.length };
    }
    return { kind: "알 수 없음", rows: [], total: 0, error: "송장 파일 형식을 알아보지 못했습니다" };
  }

  // 4.4 매칭: 주문번호 > 이름+전화 > 전화만 > 이름만(전화 없는 송장, 목록에서 이름이 한 번만 나올 때). 후보가 정확히 1개일 때만.
  function matchWaybills(orders, waybills, opts = {}) {
    const done = opts.done || new Set(), manual = opts.manual || {};
    const used = new Set(), result = [];
    // 송장 1줄이 담을 수 있는 수량: 도매처가 같은 사람의 주문 여러 건을 1줄(수량 합)로 합친 경우 그 송장을 나눠 쓴다
    const left = waybills.map(w => { const q = parseInt(w.q, 10); return isNaN(q) || q < 1 ? 1 : q; });
    const owner = {};   // 송장 → 처음 그 송장을 쓴 주문
    const nameCount = {}; orders.forEach(o => { const k = normName(o["수취인이름"]); nameCount[k] = (nameCount[k] || 0) + 1; });
    orders.forEach((o, i) => {
      const id = o["주문번호"];
      const isDone = done.has(id);
      if (!isDone && manual[id] && digits(manual[id].w)) { result.push({ i, o, status: "ok", how: "직접 입력", w: { w: digits(manual[id].w), c: normCourier(manual[id].c), src: "직접 입력", q: "" } }); return; }
      const name = normName(o["수취인이름"]), tel = digits(o["수취인전화번호"]), buyer = normName(o["구매자"]);
      const free = waybills.map((w, k) => k).filter(k => left[k] > 0);
      let how = "주문번호", m = free.filter(k => waybills[k].no && waybills[k].no === digits(id));
      if (!m.length) { how = "이름+전화"; m = free.filter(k => waybills[k].nn && (waybills[k].nn === name || waybills[k].nn === buyer) && tel && (tel === waybills[k].tt || tel === waybills[k].tt2 || (!waybills[k].tt && waybills[k].t4.length === 4 && tel.endsWith(waybills[k].t4)))); }
      if (!m.length) { how = "전화만"; m = free.filter(k => tel && (tel === waybills[k].tt || tel === waybills[k].tt2)); }
      if (!m.length) { how = "이름만"; m = free.filter(k => !waybills[k].tt && !waybills[k].t4 && waybills[k].nn && (waybills[k].nn === name || waybills[k].nn === buyer) && (nameCount[waybills[k].nn] || 0) <= 1); }
      // 이미 올린 주문: 그 송장은 '쓴 것'으로만 잡고(→ '쿠팡에 없는 송장'에 안 섞이게) 파일에는 넣지 않는다
      if (isDone) { if (m.length === 1) { used.add(m[0]); left[m[0]] -= orderQty(o); owner[m[0]] = owner[m[0]] || o; } result.push({ i, o, status: "done" }); return; }
      if (m.length !== 1) { result.push({ i, o, status: "none", candidates: m.length }); return; }
      used.add(m[0]); const w = waybills[m[0]], need = orderQty(o);
      left[m[0]] -= need; owner[m[0]] = owner[m[0]] || o;
      result.push({ i, o, status: "ok", how, w, k: m[0], need });
    });
    // 합쳐진 송장: 쿠팡은 주문마다 안심번호가 달라서, 도매처가 같은 분의 주문 여러 건을 1줄로 합치면 두 번째 주문은 전화가 안 맞는다
    //  → 수량이 남은 송장 중 그 송장을 쓴 주문과 '수취인 이름 + 주소'가 같으면 같은 송장을 붙인다
    const addrOf = o => normSpace(str(o["수취인 주소"]));
    result.forEach(x => {
      if (x.status !== "none") return;
      const o = x.o, need = orderQty(o), name = normName(o["수취인이름"]);
      const m = waybills.map((w, k) => k).filter(k => left[k] >= need && owner[k] && normName(owner[k]["수취인이름"]) === name && addrOf(owner[k]) && addrOf(owner[k]) === addrOf(o));
      if (m.length !== 1) return;
      left[m[0]] -= need; used.add(m[0]);
      Object.assign(x, { status: "ok", how: "합쳐진 송장(같은 이름·주소)", w: waybills[m[0]], k: m[0], need }); delete x.candidates;
    });
    // 수량 검사: 송장 1줄의 수량 = 그 송장을 쓴 주문들의 수량 합 (합쳐진 경우 포함)
    const sum = {}; result.forEach(x => { if (x.k !== undefined) sum[x.k] = (sum[x.k] || 0) + x.need; });
    const share = {}; result.forEach(x => { if (x.k !== undefined) share[x.k] = (share[x.k] || 0) + 1; });
    result.forEach(x => { if (x.k === undefined) return; const q = parseInt(x.w.q, 10);
      x.qtyMismatch = !isNaN(q) && q !== sum[x.k]; if (share[x.k] > 1) x.merged = share[x.k]; delete x.k; });
    const unused = waybills.filter((w, k) => !used.has(k));
    return { result, unused };
  }

  // 4.5 쿠팡 대량 업로드 파일 (formV4)
  const FORM_HEAD = ["번호", "묶음배송번호", "주문번호", "택배사", "운송장번호", "분리배송 Y/N", "분리배송 출고예정일", "주문시 출고예정일", "출고일(발송일)", "주문일", "등록상품명", "등록옵션명", "노출상품명(옵션명)", "노출상품ID", "옵션ID", "최초등록옵션명", "업체상품코드", "바코드", "결제액", "배송비구분", "배송비", "도서산간 추가배송비", "구매수(수량)", "옵션판매가(판매단가)", "구매자", "구매자전화번호", "수취인이름", "수취인전화번호", "우편번호", "수취인 주소", "배송메세지", "상품별 추가메시지", "주문자 추가메시지", "배송완료일", "구매확정일자", "개인통관번호(PCCC)", "통관용구매자전화번호", "기타", "결제위치"];
  const FORM_ALIAS = { "최초등록옵션명": "최초등록등록상품명/옵션명", "통관용구매자전화번호": "통관용수취인전화번호" };
  function makeUploadFile(matched, date = new Date(), suffix = "") {
    const ok = matched.result.filter(x => x.status === "ok");
    const data = [FORM_HEAD.map(S), ...ok.map((x, k) => FORM_HEAD.map(h => {
      if (h === "번호") return S(k + 1);
      if (h === "택배사") return S(x.w.c);
      if (h === "운송장번호") return S(x.w.w);
      return S(x.o[FORM_ALIAS[h] || h]);
    }))];
    const wb = bookOf("form", sheetFrom(data));
    return { filename: `쿠팡_송장업로드_${ymd(date)}${suffix}.xlsx`, bytes: new Uint8Array(X.write(wb, { type: "array", bookType: "xlsx" })), count: ok.length };
  }
  function verifyUpload(matched) {
    const ok = matched.result.filter(x => x.status === "ok"), ws = ok.map(x => x.w.w);
    const couriers = {}; ok.forEach(x => couriers[x.w.c] = (couriers[x.w.c] || 0) + 1);
    const known = new Set(Object.values(COURIER));
    return [
      { ok: ok.length > 0, label: `업로드 ${ok.length}건` },
      { ok: Object.keys(couriers).every(c => known.has(c)), label: "택배사: " + Object.entries(couriers).map(([c, n]) => `${c} ${n}`).join(", ") + " (모두 송장 파일 값)" },
      { ok: ws.every(w => /^\d{10,14}$/.test(w)), label: "운송장번호가 모두 숫자 10~14자리" },
      { ok: new Set(ws).size === ws.length, label: ws.length - new Set(ws).size ? `같은 운송장번호 ${ws.length - new Set(ws).size}건 중복` : "운송장번호 중복 없음" },
      { ok: !ok.some(x => x.qtyMismatch), label: ok.some(x => x.qtyMismatch) ? `수량 다른 주문 ${ok.filter(x => x.qtyMismatch).length}건 (송장은 넣음, 확인 필요)` : "수량 모두 일치" },
      { ok: FORM_HEAD.length === 39, label: "쿠팡 양식 39개 열 헤더 그대로" },
    ];
  }

  // 도매처가 안 정해진(미배정) 주문 → 쿠팡 주문목록과 같은 열 그대로 엑셀로. 맨 앞에 '미배정 사유' 한 칸만 붙인다.
  function makeUnassignedFile(assigned, date = new Date()) {
    const list = assigned.filter(a => a.status === "unassigned");
    if (!list.length) throw new Error("미배정 주문이 없습니다.");
    const head = Object.keys(list[0].order);
    const data = [["미배정 사유", ...head], ...list.map(a => [a.reason || "상품 목록에 없음", ...head.map(h => str(a.order[h]))])];
    const ws = X.utils.aoa_to_sheet(data);   // 모두 글자로 넣어 주문번호·전화번호가 숫자로 바뀌지 않게
    ws["!cols"] = data[0].map((h, i) => ({ wch: Math.min(40, Math.max(8, ...data.slice(0, 50).map(r => String(r[i] || "").length + 2))) }));
    const wb = X.utils.book_new(); X.utils.book_append_sheet(wb, ws, "미배정 주문");
    return { filename: `미배정_주문_${ymd(date).replace(/-/g, "")}.xlsx`, bytes: new Uint8Array(X.write(wb, { type: "array", bookType: "xlsx" })), count: list.length };
  }

  const api = { SUPPLIERS, readGrid, readDeliveryList, assignOrders, splitAddress, buildSupplierRows, makeSupplierFile, verifyOrders, makeUnassignedFile,
    readWaybills, matchWaybills, ORDER_FIELDS, WAYBILL_FIELDS, analyzeTemplate, analyzeWaybillSample, makeTemplateFile, cleanTemplate, u8ToB64, b64ToU8, makeUploadFile, verifyUpload, orderQty, normSpace, normCourier, digits, ymd, FORM_HEAD };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.OPCore = api;
})(typeof window !== "undefined" ? window : globalThis);
