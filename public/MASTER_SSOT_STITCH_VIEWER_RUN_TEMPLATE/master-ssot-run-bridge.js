(() => {
  "use strict";

  // The baseline uses this callback in image onload attributes but does not define it.
  // Keep the original UI from producing a ReferenceError while retaining its scrolling controls.
  window.autoScrollBox = window.autoScrollBox || function autoScrollBox(image) {
    const box = image?.closest?.(".img-preview-box");
    if (box) box.dataset.imageReady = "true";
  };

  const valueOf = (field) => field && typeof field === "object" && "value" in field ? field.value : field;
  const text = (value, fallback = "ไม่พบข้อมูลใน Run นี้") => value == null || value === "" ? fallback : String(value);
  const runListState = { filter: "ALL", query: "", mode: "PAGE", page: 1, pageSize: 50 };

  function refreshRunList() {
    const stream = document.getElementById("timelineStream");
    if (!stream) return;
    const cards = [...stream.querySelectorAll(":scope > .node-card")];
    const matchedCards = cards.filter((card) => {
      const filterMatch = runListState.filter === "ALL" || card.dataset.status === runListState.filter;
      const queryMatch = !runListState.query || card.textContent.toLocaleLowerCase().includes(runListState.query);
      return filterMatch && queryMatch;
    });
    const pages = Math.max(1, Math.ceil(matchedCards.length / runListState.pageSize));
    runListState.page = Math.min(Math.max(1, runListState.page), pages);
    const start = (runListState.page - 1) * runListState.pageSize;
    const end = Math.min(start + runListState.pageSize, matchedCards.length);
    const visible = new Set(runListState.mode === "ALL" ? matchedCards : matchedCards.slice(start, end));
    cards.forEach((card) => { card.style.display = visible.has(card) ? "block" : "none"; });

    const pageInfo = document.getElementById("pageInfoLabel");
    if (pageInfo) pageInfo.textContent = matchedCards.length ? `หน้า ${runListState.page} / ${pages} (โหนด ${start + 1} - ${end} จาก ${matchedCards.length})` : "ไม่พบโหนดที่ตรงเงื่อนไข";
    const previous = document.getElementById("btnPrevPage");
    const next = document.getElementById("btnNextPage");
    if (previous) previous.disabled = runListState.mode === "ALL" || runListState.page <= 1;
    if (next) next.disabled = runListState.mode === "ALL" || runListState.page >= pages;
    const pagination = document.getElementById("paginationControls");
    if (pagination) pagination.style.display = runListState.mode === "PAGE" ? "flex" : "none";
  }

  function bindRunControls() {
    const filters = ["ALL", "CONFIRMED", "REVIEW_REQUIRED", "NOT_FOUND", "READ_ONLY_DUPLICATE"];
    document.querySelectorAll(".controls-bar .btn-filter").forEach((button, index) => {
      const filter = filters[index];
      if (!filter) return;
      button.onclick = () => {
        runListState.filter = filter;
        runListState.page = 1;
        document.querySelectorAll(".controls-bar .btn-filter").forEach((item) => item.classList.remove("active"));
        button.classList.add("active");
        refreshRunList();
      };
    });

    const pageTab = document.getElementById("tabModePage");
    const allTab = document.getElementById("tabModeAll");
    if (pageTab) pageTab.onclick = () => {
      runListState.mode = "PAGE";
      pageTab.classList.add("active");
      allTab?.classList.remove("active");
      refreshRunList();
    };
    if (allTab) allTab.onclick = () => {
      runListState.mode = "ALL";
      allTab.classList.add("active");
      pageTab?.classList.remove("active");
      refreshRunList();
    };

    const previous = document.getElementById("btnPrevPage");
    const next = document.getElementById("btnNextPage");
    if (previous) previous.onclick = () => { runListState.page -= 1; refreshRunList(); };
    if (next) next.onclick = () => { runListState.page += 1; refreshRunList(); };
    const search = document.getElementById("searchBox");
    if (search) search.oninput = () => {
      runListState.query = search.value.trim().toLocaleLowerCase();
      runListState.page = 1;
      refreshRunList();
    };
  }

  function appendDetail(parent, label, value) {
    const item = document.createElement("div");
    item.className = "detail-item";
    const name = document.createElement("strong");
    name.textContent = `${label}: `;
    const detail = document.createElement("span");
    detail.className = "detail-val";
    detail.textContent = text(value);
    item.append(name, detail);
    parent.append(item);
  }

  function appendEvidenceSection(card, heading, lines, className) {
    if (!lines.length) return;
    const section = document.createElement("div");
    section.className = className;
    const title = document.createElement("strong");
    title.textContent = heading;
    section.append(title);
    const list = document.createElement("ul");
    for (const line of lines) {
      const item = document.createElement("li");
      item.textContent = line;
      list.append(item);
    }
    section.append(list);
    card.append(section);
  }

  function statusFor(node) {
    const statuses = (node.events || []).map((event) => event.review_status || event.status).filter(Boolean);
    if (statuses.includes("CONFIRMED")) return "CONFIRMED";
    if (statuses.includes("REVIEW_REQUIRED")) return "REVIEW_REQUIRED";
    if (statuses.includes("READ_ONLY_DUPLICATE")) return "READ_ONLY_DUPLICATE";
    if (statuses.includes("NOT_FOUND")) return "NOT_FOUND";
    return text(node.status, "NOT_FOUND").toUpperCase().replaceAll(/[^A-Z0-9_-]/g, "_");
  }

  function renderNode(node, index) {
    const card = document.createElement("article");
    const statusValue = statusFor(node);
    card.className = `node-card status-${statusValue}`;
    card.dataset.status = statusValue;
    card.dataset.hasDup = statusValue === "READ_ONLY_DUPLICATE" ? "true" : "false";

    const top = document.createElement("div");
    top.className = "node-top";
    const indexLabel = document.createElement("div");
    indexLabel.className = "node-idx";
    indexLabel.textContent = `#RUN-${String(index + 1).padStart(3, "0")}: ${text(node.title)}`;
    const badge = document.createElement("span");
    badge.className = "status-badge";
    badge.textContent = statusValue;
    top.append(indexLabel, badge);
    card.append(top);

    const details = document.createElement("div");
    details.className = "node-details";
    const firstEvent = node.events?.[0];
    const source = firstEvent?.source || {};
    appendDetail(details, "ไฟล์ต้นฉบับ", source.file_name || node.title);
    appendDetail(details, "รหัสหลักฐาน", node.sourceIds?.join(", "));
    appendDetail(details, "หน้าอ้างอิง", firstEvent?.source?.page_number ?? node.pageNumber);
    appendDetail(details, "SHA-256", source.sha256);
    card.append(details);

    const messages = (node.messages || []).map((message) => {
      const page = message.page_number == null ? "" : ` · หน้า ${message.page_number}`;
      return `ข้อความจาก ${text(message.file_name, node.title)}${page} · ${text(message.status)}: ${text(message.text)}`;
    });
    appendEvidenceSection(card, "ข้อความสนทนาจาก Run", messages, "ocr-preview-box");

    const eventLines = [];
    for (const event of node.events || []) {
      const fields = event.fields || {};
      const data = [
        ["วันเวลา", event.occurred_at || valueOf(fields.date)],
        ["เวลา", valueOf(fields.time)],
        ["ชื่อผู้โอน", valueOf(fields.sender_name)],
        ["ธนาคารต้นทาง", valueOf(fields.sender_bank)],
        ["บัญชีต้นทาง", valueOf(fields.sender_account)],
        ["จำนวนเงิน", valueOf(fields.amount) == null ? null : `${Number(valueOf(fields.amount)).toLocaleString("th-TH", { minimumFractionDigits: 2 })} บาท`],
        ["ธนาคารปลายทาง", valueOf(fields.receiver_bank)],
        ["ชื่อผู้รับโอน", valueOf(fields.receiver_name)],
        ["บัญชีปลายทาง", valueOf(fields.receiver_account)],
        ["เลขอ้างอิง", valueOf(fields.reference_no)],
        ["บันทึกช่วยจำ", valueOf(fields.memo)],
        ["ผลการตรวจ", event.review_status || event.status],
      ];
      eventLines.push(`${text(event.title)} · ${data.filter(([, value]) => value != null && value !== "").map(([label, value]) => `${label}: ${value}`).join(" · ")}`);
    }
    appendEvidenceSection(card, "รายการและสถานะจาก Run", eventLines, "forensic-bullets-box");

    const bounds = source.bounds;
    if (bounds) appendDetail(card, "พิกัดต้นฉบับ", JSON.stringify(bounds));
    if (node.preview) {
      const preview = document.createElement("div");
      preview.className = "img-preview-box";
      const image = document.createElement("img");
      image.className = "img-thumb";
      image.src = node.preview;
      image.alt = text(node.title, "ภาพต้นฉบับจาก Run");
      image.loading = "lazy";
      image.onclick = () => window.openModal?.(node.preview, text(node.title), "Run source");
      preview.append(image);
      card.append(preview);
    }
    if (!node.events?.length && !node.messages?.length) {
      appendEvidenceSection(card, "สถานะข้อมูล", ["ไม่พบข้อความหรือรายการธุรกรรมใน Run สำหรับแหล่งนี้"], "ocr-preview-box");
    }
    return card;
  }

  function updateSummary(run, nodes) {
    const values = document.querySelectorAll(".stats-grid .stat-card .stat-val");
    const labels = document.querySelectorAll(".stats-grid .stat-card .stat-label");
    const duplicates = run.duplicateCount || 0;
    const sources = run.sourceCount || 0;
    const transactions = run.transactionCount || 0;
    const messages = run.messageCount || 0;
    const confirmed = nodes.filter((node) => statusFor(node) === "CONFIRMED").length;
    const review = nodes.filter((node) => statusFor(node) === "REVIEW_REQUIRED").length;
    const valuesByMetric = [sources, Math.max(0, sources - duplicates), duplicates, transactions, messages, review];
    const labelsByMetric = ["แหล่งหลักฐานใน Run", "ไฟล์ที่ประมวลผล", "ไฟล์ซ้ำแบบอ่านอย่างเดียว", "รายการธุรกรรมใน Run", "ข้อความแชทใน Run", `รายการรอตรวจ · ยืนยัน ${confirmed}`];
    values.forEach((element, index) => { if (valuesByMetric[index] != null) element.textContent = String(valuesByMetric[index]); });
    labels.forEach((element, index) => { if (labelsByMetric[index]) element.textContent = labelsByMetric[index]; });

    const buttons = [...document.querySelectorAll(".controls-bar .btn-filter")];
    const counts = {
      ALL: nodes.length,
      CONFIRMED: nodes.filter((node) => statusFor(node) === "CONFIRMED").length,
      REVIEW_REQUIRED: review,
      NOT_FOUND: nodes.filter((node) => statusFor(node) === "NOT_FOUND").length,
      READ_ONLY_DUPLICATE: nodes.filter((node) => statusFor(node) === "READ_ONLY_DUPLICATE").length,
    };
    const filters = [
      ["ALL", `ดูทั้งหมด (${counts.ALL})`],
      ["CONFIRMED", `ยืนยันแล้ว (${counts.CONFIRMED})`],
      ["REVIEW_REQUIRED", `รอตรวจทาน (${counts.REVIEW_REQUIRED})`],
      ["NOT_FOUND", `ไม่พบข้อมูล (${counts.NOT_FOUND})`],
      ["READ_ONLY_DUPLICATE", `ไฟล์ซ้ำ · อ่านอย่างเดียว (${counts.READ_ONLY_DUPLICATE})`],
    ];
    buttons.forEach((button, index) => {
      const [filter, label] = filters[index] || [];
      if (!filter) return;
      button.textContent = label;
    });
    bindRunControls();
  }

  function renderRun(run) {
    const stream = document.getElementById("timelineStream");
    if (!stream) return;
    const nodes = Array.isArray(run.nodes) ? run.nodes : [];
    stream.replaceChildren(...nodes.map(renderNode));

    const title = document.querySelector(".sticky-titlebar .st-title");
    if (title) {
      title.textContent = "◷ Timeline · หลักฐานและเหตุการณ์จากงานประมวลผลเดียวกัน";
      let badge = document.getElementById("selectedRunBadge");
      if (!badge) {
        badge = document.createElement("span");
        badge.id = "selectedRunBadge";
        badge.style.cssText = "display:block;margin-top:4px;color:#67e8f9;font:11px ui-monospace,monospace;overflow-wrap:anywhere";
        title.append(badge);
      }
      badge.textContent = `Run ID: ${run.runId} · ${run.mode} · สถานะ ${run.status}`;
    }

    const brandDescription = document.querySelector(".master-tool-row .app-tool-btn.active .at-desc");
    if (brandDescription) brandDescription.textContent = `ดู ${nodes.length} เหตุการณ์จาก Run ที่เลือก`;
    const subtitle = document.querySelector(".top-header .header-sub");
    if (subtitle) subtitle.textContent = `ข้อมูลจาก Run ${run.runId} · แต่ละรายการอ้างอิงไฟล์และรายละเอียดที่บันทึกไว้ในงานเดียวกัน`;
    updateSummary(run, nodes);
    runListState.filter = "ALL";
    runListState.query = "";
    runListState.page = 1;
    runListState.mode = "PAGE";
    const search = document.getElementById("searchBox");
    if (search) search.value = "";
    document.getElementById("tabModePage")?.classList.add("active");
    document.getElementById("tabModeAll")?.classList.remove("active");
    refreshRunList();
  }

  window.addEventListener("message", (event) => {
    if (event.origin !== window.location.origin) return;
    const message = event.data;
    if (!message || message.type !== "digital-evidence:timeline-run" || message.version !== 1 || !message.run || typeof message.run.runId !== "string") return;
    renderRun(message.run);
  });
})();
