import { api } from "../../api.js";
import { toast, openSheet, closeSheet } from "../../ui.js";
import { icon, escapeHtml, fmtInt, ICONS, toggleSwitch, debounce, reorderChip, fmtPlanLine } from "../../util.js";
import { t, tf, productName } from "../../i18n.js";
import { state } from "../../state.js";
import { isAdmin, isViewOnly, canReadAllBranches } from "../../session.js";
import { exportRowsToSheet, sheetRowsToImport, loadXlsx } from "../../sku-xlsx.js";
import { groupSkusByType, skuSizeLabel, skuLabel, weightLabel, splitWeight, setSizeLabels } from "../../sku-groups.js";
import { sizeBuilderHtml, mountSizeBuilder, partsOfSize } from "../../size-builder.js";
import { skeletonList } from "../../skeleton.js";

// The catalogue (name, type, size, active; Types and Sizes) is admin only.
// Every logged-in user runs their own branch: which SKUs it carries, its
// min stock and lead time, and adding a SKU (decided 2026-11-17).
const canEditCatalogue = () => isAdmin(state.user);
const canEditBranch = () => !!state.user && !isViewOnly(state.user);
const canEdit = canEditCatalogue;
const typeLabel = (ty) => productName(ty.name_en, ty.name_lo);
const num = (n) => String(Math.round(Number(n) * 1000) / 1000);

let activeTab = "sku";
// The unit list (Settings > SKU > Units), loaded with the SKU tab for the size builder.
let skuUnits = [];
let skuGroupFilter = "all"; // "all" | type_id
let skuSizeFilter = "all"; // "all" | weight_id
let skuSearchQuery = "";
// The branch shown: an admin picks one (remembered while the app is open);
// a staff / manager always sees their own.
let adminBranch = null;
const branchList = () => state.meta?.branches ?? [];
function skuBranch() {
  if (!canReadAllBranches(state.user)) return state.user?.branchId ?? null;
  if (!adminBranch || !branchList().some((b) => b.branch_id === adminBranch)) adminBranch = branchList()[0]?.branch_id ?? null;
  return adminBranch;
}
// SKUs the branch does not carry are hidden until asked for.
let showNotCarried = false;
// The branch's min stock + lead time rules and the defaults (Settings > SKU is
// where they are set; per branch since 2026-11-17, migration 15).
let plan = { rules: [], config: { defaultLeadTimeDays: 7, warningMarginDays: 3 } };
// Runway status of each SKU in the branch shown (sku_id -> row).
let statusBySku = new Map();
// Type groups the user opened in the SKU list (key = type_id, "none" = no type).
// Starts empty: every group collapsed. Kept while the app is open.
const openTypes = new Set();

export async function renderSku(root) {
  skuGroupFilter = "all";
  skuSizeFilter = "all";
  skuSearchQuery = "";
  root.innerHTML = `
    <div class="mb-3 flex rounded-lg bg-gray-200 p-0.5">
      <button data-tab="type" class="sku-tab flex-1 rounded-md px-3 py-1.5 text-xs font-bold">${t("settings.tabType")}</button>
      <button data-tab="unit" class="sku-tab flex-1 rounded-md px-3 py-1.5 text-xs font-bold">${t("settings.tabUnit")}</button>
      <button data-tab="sku" class="sku-tab flex-1 rounded-md px-3 py-1.5 text-xs font-bold">${t("settings.tabSku")}</button>
    </div>
    <div id="sku-tab-body"></div>
  `;
  root.querySelectorAll(".sku-tab").forEach((btn) => {
    btn.addEventListener("click", async () => {
      activeTab = btn.dataset.tab;
      paintTabs(root);
      await renderTab(root);
    });
  });
  paintTabs(root);
  await renderTab(root);
}

function paintTabs(root) {
  root.querySelectorAll(".sku-tab").forEach((btn) => {
    const active = btn.dataset.tab === activeTab;
    btn.classList.toggle("bg-white", active);
    btn.classList.toggle("shadow-card", active);
    btn.classList.toggle("text-brand-700", active);
    btn.classList.toggle("text-gray-600", !active);
  });
}

async function renderTab(root) {
  const body = root.querySelector("#sku-tab-body");
  body.innerHTML = skeletonList(8);
  if (activeTab === "type") return renderTypeTab(body);
  if (activeTab === "unit") return renderUnitTab(body);
  return renderSkuTab(body);
}

// --- Type tab ---

async function renderTypeTab(body) {
  const { types } = await api.skuTypes();
  body.innerHTML = `
    ${canEdit() ? `<button id="add-type" class="btn-primary mb-3 w-full py-2.5 text-xs">${t("settings.addType")}</button>` : ""}
    <div class="card divide-y divide-hairline p-0">
      ${types.map((ty) => typeRow(ty)).join("") || `<div class="py-6 text-center text-xs text-gray-500">—</div>`}
    </div>
  `;
  body.querySelector("#add-type")?.addEventListener("click", () => openTypeForm(null, body));
  body.querySelectorAll("[data-edit-type]").forEach((btn) =>
    btn.addEventListener("click", () => canEdit() && openTypeForm(types.find((ty) => ty.type_id === btn.dataset.editType), body))
  );
  body.querySelectorAll("[data-toggle-type]").forEach((btn) =>
    btn.addEventListener("click", async () => {
      const ty = types.find((x) => x.type_id === btn.dataset.toggleType);
      await api.updateSkuType(ty.type_id, { active: !ty.active });
      renderTypeTab(body);
    })
  );
}

function typeRow(ty) {
  return `
    <div class="flex items-center gap-2.5 px-4 py-3">
      <span class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-600">${icon(ty.icon, "h-4 w-4")}</span>
      <${isViewOnly(state.user) ? "div" : `button data-edit-type="${ty.type_id}"`} class="min-w-0 flex-1 text-left">
        <span class="block truncate text-xs font-bold text-gray-900">${escapeHtml(productName(ty.name_en, ty.name_lo))}</span>
        <span class="block text-[10px] text-gray-500">${ty.active ? t("settings.activeLabel") : t("settings.inactiveLabel")}</span>
      </${isViewOnly(state.user) ? "div" : "button"}>
      ${canEdit() ? toggleSwitch(ty.active, `data-toggle-type="${ty.type_id}"`) : ""}
    </div>`;
}

function openTypeForm(existing, body) {
  const iconKeys = Object.keys(ICONS);
  let selectedIcon = existing?.icon ?? iconKeys[0];
  openSheet(
    `
    <label for="type-name" class="mb-1.5 block text-xs font-bold text-gray-600">${t("settings.typeNameOneLabel")}</label>
    <input id="type-name" type="text" lang="lo" maxlength="60" value="${existing ? escapeHtml(typeLabel(existing)) : ""}" class="input-filled" />
    ${existing ? `<p class="mt-1.5 text-[11px] text-gray-500">${t("settings.typeRenameHint")}</p>` : ""}
    <label class="mt-3 mb-1.5 block text-xs font-bold text-gray-600">${t("settings.typeIconLabel")}</label>
    <div class="grid grid-cols-4 gap-2">
      ${iconKeys
        .map(
          (key) =>
            `<button data-icon="${key}" class="type-icon-opt flex h-11 items-center justify-center rounded-xl border-2 ${key === selectedIcon ? "border-brand-600 bg-brand-50 text-brand-600" : "border-hairline text-gray-500"}">${icon(key, "h-5 w-5")}</button>`
        )
        .join("")}
    </div>
    <button id="save-type" class="btn-primary mt-4 w-full">${t("settings.save")}</button>
  `,
    {
      title: existing ? t("settings.editType") : t("settings.addType"),
      onMount: (sheetBody) => {
        sheetBody.querySelectorAll(".type-icon-opt").forEach((btn) => {
          btn.addEventListener("click", () => {
            selectedIcon = btn.dataset.icon;
            sheetBody.querySelectorAll(".type-icon-opt").forEach((b) => {
              const active = b.dataset.icon === selectedIcon;
              b.classList.toggle("border-brand-600", active);
              b.classList.toggle("bg-brand-50", active);
              b.classList.toggle("text-brand-600", active);
              b.classList.toggle("border-hairline", !active);
              b.classList.toggle("text-gray-500", !active);
            });
          });
        });
        sheetBody.querySelector("#save-type").addEventListener("click", async () => {
          const name = sheetBody.querySelector("#type-name").value.trim();
          if (!name) return toast(t("settings.needTypeName"), "error");
          const payload = { name, icon: selectedIcon };
          if (existing) await api.updateSkuType(existing.type_id, payload);
          else await api.createSkuType(payload);
          closeSheet();
          toast(t("settings.save"), "success");
          renderTypeTab(body);
        });
      },
    }
  );
}

// --- Units tab ---
// A unit and the grams in 1 of it (decided 2026-11-25). Sizes are built from
// these in the SKU form, so "4 ບາດ 2 ສະຫຼຶງ" needs no size of its own here.

async function renderUnitTab(body) {
  const [{ units }, { weights }] = await Promise.all([api.skuUnits(), api.skuWeights()]);
  body.innerHTML = `
    ${canEdit() ? `<button id="add-unit" class="btn-primary mb-3 w-full py-2.5 text-xs">${t("settings.addUnit")}</button>` : ""}
    <p class="mb-2 px-1 text-[11px] leading-snug text-gray-600">${t("settings.unitsIntro")}</p>
    <div class="card divide-y divide-hairline p-0">
      ${units.map((u) => unitRow(u, weights)).join("") || `<div class="py-6 text-center text-xs text-gray-500">—</div>`}
    </div>
  `;
  body.querySelector("#add-unit")?.addEventListener("click", () => openUnitForm(null, body, units, weights));
  body.querySelectorAll("[data-edit-unit]").forEach((btn) =>
    btn.addEventListener("click", () => canEdit() && openUnitForm(units.find((u) => u.unit === btn.dataset.editUnit), body, units, weights))
  );
  body.querySelectorAll("[data-toggle-unit]").forEach((btn) =>
    btn.addEventListener("click", async () => {
      const u = units.find((x) => x.unit === btn.dataset.toggleUnit);
      btn.disabled = true;
      try {
        await api.updateSkuUnit(u.unit, { active: !u.active });
      } finally {
        btn.disabled = false;
      }
      renderUnitTab(body);
    })
  );
}

// Sizes made with a unit (their grams follow the unit's).
const sizesUsing = (unit, weights) => weights.filter((w) => partsOfSize(w).some((p) => p.unit === unit));

function unitRow(u, weights) {
  const used = sizesUsing(u.unit, weights).length;
  const managed = state.meta?.config?.stock_out_mode === 'company' && ['ບາດ','ສະຫຼຶງ','ຫຸນ'].includes(u.unit);
  return `
    <div class="flex items-center gap-2.5 px-4 py-3">
      <${isViewOnly(state.user) ? "div" : `button ${managed?'disabled':''} data-edit-unit="${escapeHtml(u.unit)}"`} class="flex min-w-0 flex-1 items-center gap-3 text-left">
        <span lang="lo" class="lao min-w-0 flex-1 truncate text-sm font-bold text-gray-900">${escapeHtml(u.unit)}</span>
        <span class="shrink-0 text-right">
          <span class="block text-xs font-bold tabular-nums text-gray-900">${num(u.gram_value)} ${t("settings.gramShort")}</span>
          <span class="block text-[10px] text-gray-500">${u.active ? escapeHtml(tf("settings.unitUsedBy", { n: used })) : t("settings.inactiveLabel")}</span>
        </span>
      </${isViewOnly(state.user) ? "div" : "button"}>
      ${canEdit() && !managed ? toggleSwitch(u.active, `data-toggle-unit="${escapeHtml(u.unit)}" aria-label="${escapeHtml(u.unit)}"`) : ""}
    </div>`;
}

function openUnitForm(existing, body, units, weights) {
  const used = existing ? sizesUsing(existing.unit, weights).length : 0;
  openSheet(
    `
    <div class="grid grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] gap-2">
      <div class="min-w-0">
        <label for="unit-name" class="mb-1.5 block text-xs font-bold text-gray-600">${t("settings.unitNameLabel")}</label>
        <input id="unit-name" type="text" lang="lo" maxlength="30" ${existing ? "disabled" : ""} value="${existing ? escapeHtml(existing.unit) : ""}" class="input-filled lao" />
      </div>
      <div class="min-w-0">
        <label for="unit-grams" class="mb-1.5 block text-xs font-bold text-gray-600">${t("settings.unitGramsLabel")}</label>
        <input id="unit-grams" type="number" step="any" min="0" inputmode="decimal" value="${existing ? num(existing.gram_value) : ""}" class="input-filled tabular-nums" />
      </div>
    </div>
    <p id="unit-preview" role="status" class="mt-2 text-[11px] font-semibold text-gray-600"></p>
    ${existing ? `<p class="mt-1 text-[11px] leading-snug text-gray-500">${t("settings.unitRenameHint")}</p>` : ""}
    ${used > 0 ? `<p class="mt-2 rounded-xl bg-warning-bg px-3 py-2 text-[11px] font-semibold leading-snug text-warning">${escapeHtml(tf("settings.unitRecalcHint", { n: used }))}</p>` : ""}
    <p id="unit-error" role="alert" class="mt-1 hidden text-xs font-semibold text-danger"></p>
    <button id="save-unit" class="btn-primary mt-4 w-full">${t("settings.save")}</button>
  `,
    {
      title: existing ? t("settings.editUnit") : t("settings.addUnit"),
      onMount: (sheetBody) => {
        const $ = (sel) => sheetBody.querySelector(sel);
        const nameEl = $("#unit-name");
        const gramsEl = $("#unit-grams");
        const show = () => {
          const n = nameEl.value.trim();
          const g = Number(gramsEl.value);
          $("#unit-preview").textContent = n && g > 0 ? `1 ${n} = ${num(g)} ${t("settings.gramShort")}` : "";
        };
        nameEl.addEventListener("input", show);
        gramsEl.addEventListener("input", show);
        show();
        const fail = (msg) => {
          const el = $("#unit-error");
          el.textContent = msg;
          el.classList.remove("hidden");
        };
        $("#save-unit").addEventListener("click", async (e) => {
          const unit = nameEl.value.trim();
          const gram_value = Number(gramsEl.value);
          if (!existing && (!unit || /\d/.test(unit))) return fail(t("settings.needUnitName"));
          if (!existing && units.some((u) => u.unit === unit)) return fail(t("err.UNIT_EXISTS"));
          if (!(gram_value > 0)) return fail(t("settings.needUnitGrams"));
          const btn = e.currentTarget;
          btn.disabled = true;
          let res;
          try {
            res = existing ? await api.updateSkuUnit(existing.unit, { gram_value }) : await api.createSkuUnit({ unit, gram_value });
          } catch (err) {
            btn.disabled = false;
            return fail(err.message || t("err.SERVER_ERROR"));
          }
          closeSheet();
          toast(res?.resized ? tf("settings.unitResized", { n: res.resized }) : t("settings.save"), "success");
          renderUnitTab(body);
        });
      },
    }
  );
}

// --- SKU tab ---

async function renderSkuTab(body) {
  const branchId = skuBranch();
  const [{ skus: allSkus }, { types }, { weights }, { units }, rules] = await Promise.all([
    api.skus({ all: canReadAllBranches(state.user), branchId }),
    api.skuTypes(),
    api.skuWeights(),
    api.skuUnits(),
    api.replenishmentRules(branchId),
  ]);
  skuUnits = units;
  setSizeLabels(weights);
  const activeTypes = types.filter((ty) => ty.active);
  const activeWeights = weights.filter((w) => w.active);
  plan = rules;
  const notCarried = allSkus.filter((s) => s.carried === false).length;
  const skus = showNotCarried ? allSkus : allSkus.filter((s) => s.carried !== false);

  const searchOpen = skuSearchQuery.trim().length > 0;

  body.innerHTML = `
    <div class="mb-1.5 flex items-center gap-1.5">
      ${
      canReadAllBranches(state.user)
          ? `<select id="sku-branch" lang="lo" aria-label="${t("settings.branchPick")}" class="chip min-h-0 w-auto max-w-[40%] shrink-0 truncate border-hairline bg-white text-[11px] font-bold text-gray-900">
        ${branchList().map((b) => `<option value="${escapeHtml(b.branch_id)}" ${b.branch_id === branchId ? "selected" : ""}>${escapeHtml(productName(b.name_en, b.name_lo))}</option>`).join("")}
      </select>`
          : ""
      }
      <select id="sku-group-filter" class="chip min-h-0 min-w-0 flex-1 truncate border-hairline bg-white text-[11px] text-gray-600">
        <option value="all">${t("settings.filterGroupShort")}</option>
        ${types.map((ty) => `<option value="${ty.type_id}" ${skuGroupFilter === ty.type_id ? "selected" : ""}>${escapeHtml(typeLabel(ty))}</option>`).join("")}
      </select>
      <select id="sku-size-filter" class="chip min-h-0 min-w-0 flex-1 truncate border-hairline bg-white text-[11px] text-gray-600">
        <option value="all">${t("settings.filterSizeShort")}</option>
        ${weights.map((w) => `<option value="${w.weight_id}" ${skuSizeFilter === w.weight_id ? "selected" : ""}>${escapeHtml(w.name_en || weightLabel(w.gram_value))}</option>`).join("")}
      </select>
      <button id="sku-search-toggle" aria-label="${t("settings.searchPlaceholder")}" class="tap-target flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-hairline text-gray-500 ${searchOpen ? "border-brand-600 bg-brand-50 text-brand-600" : "bg-white"}">
        <svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3"><circle cx="11" cy="11" r="6.5"/><path stroke-linecap="round" d="M20 20l-4.3-4.3"/></svg>
      </button>
      ${
        canEditBranch()
          ? `<button id="import-xlsx" aria-label="${t("settings.importExport")}" class="tap-target flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-hairline bg-white text-gray-500">
        <svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3"><path stroke-linecap="round" stroke-linejoin="round" d="M12 15V4M8 8l4-4 4 4"/><path stroke-linecap="round" d="M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/></svg>
      </button>
      <button id="add-sku" aria-label="${t("settings.addSku")}" class="tap-target flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-600 text-white shadow-pop active:scale-95">
        <svg class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path stroke-linecap="round" d="M12 5v14M5 12h14"/></svg>
      </button>`
          : ""
      }
    </div>
    <div id="sku-search-row" class="mb-3 ${searchOpen ? "" : "hidden"}">
      <input id="sku-search" type="search" placeholder="${t("settings.searchPlaceholder")}" value="${escapeHtml(skuSearchQuery)}"
        class="chip min-h-0 w-full border-hairline bg-white text-gray-600 placeholder:text-gray-400" />
    </div>
    <p class="mb-2 flex flex-wrap gap-x-3 px-1 text-[11px] font-medium text-gray-600">
      <span class="font-semibold">${fmtInt(skus.filter((s) => s.active).length)} ${t("settings.activeSkus")}</span>
      <span>${escapeHtml(tf("replen.defaults", { lead: num(plan.config.defaultLeadTimeDays) }))}</span>
    </p>
    <div id="sku-list-wrap"></div>
    ${
      notCarried > 0
        ? `<button id="sku-not-carried" class="tap-target mt-1 w-full text-center text-[11px] font-bold text-brand-700">${escapeHtml(tf(showNotCarried ? "settings.hideNotCarried" : "settings.showNotCarried", { n: fmtInt(notCarried) }))}</button>`
        : ""
    }
  `;

  body.querySelector("#sku-branch")?.addEventListener("change", (e) => {
    adminBranch = e.target.value;
    body.innerHTML = skeletonList(8);
    renderSkuTab(body);
  });
  body.querySelector("#sku-not-carried")?.addEventListener("click", () => {
    showNotCarried = !showNotCarried;
    renderSkuTab(body);
  });

  body.querySelector("#import-xlsx")?.addEventListener("click", () => openImportSheet(body));
  body.querySelector("#add-sku")?.addEventListener("click", () => openSkuForm(null, activeTypes, activeWeights, types, weights, body));
  body.querySelector("#sku-group-filter").addEventListener("change", (e) => {
    skuGroupFilter = e.target.value;
    renderSkuList(body, skus, types, weights, activeTypes, activeWeights);
  });
  body.querySelector("#sku-size-filter").addEventListener("change", (e) => {
    skuSizeFilter = e.target.value;
    renderSkuList(body, skus, types, weights, activeTypes, activeWeights);
  });
  body.querySelector("#sku-search-toggle").addEventListener("click", () => {
    const row = body.querySelector("#sku-search-row");
    const nowHidden = !row.classList.contains("hidden");
    row.classList.toggle("hidden", nowHidden);
    if (nowHidden) {
      skuSearchQuery = "";
      body.querySelector("#sku-search").value = "";
      renderSkuList(body, skus, types, weights, activeTypes, activeWeights);
    } else {
      body.querySelector("#sku-search").focus();
    }
  });
  body.querySelector("#sku-search").addEventListener(
    "input",
    debounce((e) => {
      skuSearchQuery = e.target.value;
      renderSkuList(body, skus, types, weights, activeTypes, activeWeights);
    }, 300)
  );

  renderSkuList(body, skus, types, weights, activeTypes, activeWeights);
  // Status badges arrive after the list (one request per branch).
  loadStatuses().then(() => body.isConnected && renderSkuList(body, skus, types, weights, activeTypes, activeWeights));
}

const STATUS_RANK = { order_now: 0, late: 1, ordered: 2, ok: 3, no_min: 4 };

async function loadStatuses() {
  const branchId = skuBranch();
  const branchIds = branchId ? [branchId] : [];
  const results = await Promise.all(branchIds.map((b) => api.replenishment(b).catch(() => null)));
  const next = new Map();
  for (const res of results) {
    for (const row of res?.rows ?? []) {
      const cur = next.get(row.sku_id);
      if (!cur || STATUS_RANK[row.status] < STATUS_RANK[cur.status]) next.set(row.sku_id, row);
    }
  }
  statusBySku = next;
}

// The branch's rule of a SKU or a Type, if any (the API sends only that branch's).
const ruleOf = (scope, key) => plan.rules.find((r) => r.scope === scope && r.scope_key === key) ?? null;

// What applies to a SKU: its own value, else its Type's, else no min / the default lead.
function planOf(s) {
  const own = ruleOf("sku", s.sku_id);
  const type = s.type_id ? ruleOf("type", s.type_id) : null;
  const min = own?.min_qty ?? type?.min_qty ?? null;
  const lead = own?.lead_time_days ?? type?.lead_time_days ?? null;
  return { own, type, min, lead: lead ?? plan.config.defaultLeadTimeDays, leadSet: lead != null };
}

function visibleSkus(skus) {
  const q = skuSearchQuery.trim().toLowerCase();
  return skus.filter(
    (s) =>
      (skuGroupFilter === "all" || s.type_id === skuGroupFilter) &&
      (skuSizeFilter === "all" || s.weight_id === skuSizeFilter) &&
      (!q || s.name_en.toLowerCase().includes(q) || (s.name_lo ?? "").toLowerCase().includes(q) || skuLabel(s).toLowerCase().includes(q))
  );
}

const CHEVRON = `<svg class="h-4 w-4 shrink-0 transition-transform" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path stroke-linecap="round" stroke-linejoin="round" d="M9 6l6 6-6 6"/></svg>`;

function renderSkuList(body, skus, types, weights, activeTypes, activeWeights) {
  const groups = groupSkusByType(visibleSkus(skus), types, weights);
  // While searching or filtering, every matching group is shown open.
  const filtering = skuSearchQuery.trim() !== "" || skuGroupFilter !== "all" || skuSizeFilter !== "all";
  const keyOf = (g) => g.typeId ?? "none";
  const isOpen = (g) => filtering || openTypes.has(keyOf(g));
  const allOpen = groups.length > 0 && groups.every(isOpen);

  const wrap = body.querySelector("#sku-list-wrap");
  wrap.innerHTML = groups.length
    ? `
    ${
      filtering
        ? ""
        : `<div class="mb-1.5 flex justify-end"><button id="sku-toggle-all" class="tap-target px-1 text-[11px] font-bold text-brand-700">${allOpen ? t("settings.collapseAll") : t("settings.expandAll")}</button></div>`
    }
    ${groups
      .map((g) => {
        const open = isOpen(g);
        const name = g.type ? productName(g.type.name_en, g.type.name_lo) : "—";
        return `
      <div class="mb-2">
        <div class="flex items-center gap-1.5 pr-2">
          <button data-type-toggle="${escapeHtml(keyOf(g))}" aria-expanded="${open}" aria-controls="sku-grp-${escapeHtml(keyOf(g))}" ${filtering ? "disabled" : ""}
            class="focus-ring flex min-w-0 flex-1 items-center gap-2 rounded-xl px-2 py-2 text-left text-gray-600 ${filtering ? "" : "active:bg-gray-100"}">
            <span class="${open ? "rotate-90" : ""} inline-flex">${CHEVRON}</span>
            <span lang="lo" class="lao min-w-0 flex-1 truncate text-xs font-extrabold uppercase tracking-wide">${escapeHtml(name)}</span>
          </button>
          ${
            canEditBranch() && g.typeId
              ? `<button data-type-plan="${escapeHtml(g.typeId)}" class="flex h-6 shrink-0 items-center rounded-full border border-brand-600 px-2 text-[10px] font-bold text-brand-700 active:bg-brand-50">${t("settings.typeSetAll")}</button>`
              : ""
          }
          <span class="shrink-0 rounded-full bg-gray-200 px-2 py-0.5 text-[10px] font-bold text-gray-600">${g.items.length}</span>
        </div>
        ${
          canEditBranch() && g.typeId && typePlanText(g.typeId)
            ? `<div class="-mt-1 mb-1.5 truncate px-8 text-[11px] text-gray-500">${escapeHtml(typePlanText(g.typeId))}</div>`
            : ""
        }
        <div id="sku-grp-${escapeHtml(keyOf(g))}" class="card divide-y divide-hairline p-0 ${open ? "" : "hidden"}">
          ${open ? g.items.map((s) => skuRow(s)).join("") : ""}
        </div>
      </div>`;
      })
      .join("")}`
    : `<div class="card p-0"><div class="py-6 text-center text-xs text-gray-500">—</div></div>`;

  const rerender = () => renderSkuList(body, skus, types, weights, activeTypes, activeWeights);
  wrap.querySelector("#sku-toggle-all")?.addEventListener("click", () => {
    if (allOpen) openTypes.clear();
    else groups.forEach((g) => openTypes.add(keyOf(g)));
    rerender();
  });
  wrap.querySelectorAll("[data-type-toggle]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const key = btn.dataset.typeToggle;
      if (openTypes.has(key)) openTypes.delete(key);
      else openTypes.add(key);
      rerender();
    })
  );
  wrap.querySelectorAll("[data-type-plan]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const g = groups.find((x) => x.typeId === btn.dataset.typePlan);
      if (g) openTypePlanSheet(g, skus, body);
    })
  );
  wrap.querySelectorAll("[data-edit-sku]").forEach((btn) =>
    btn.addEventListener("click", () => canEditBranch() && openSkuForm(skus.find((s) => s.sku_id === btn.dataset.editSku), activeTypes, activeWeights, types, weights, body))
  );
  // The switch on a row = "this branch carries it". Off is refused while the
  // branch still holds the SKU (err.STOCK_HELD).
  wrap.querySelectorAll("[data-carried-sku]").forEach((btn) =>
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const s = skus.find((x) => x.sku_id === btn.dataset.carriedSku);
      btn.disabled = true;
      try {
        await api.setCarried(s.sku_id, skuBranch(), s.carried === false);
      } finally {
        btn.disabled = false;
      }
      renderSkuTab(body);
    })
  );
}

// "ຂັ້ນຕ່ຳ 5 · ໄລຍະສັ່ງ 7 ມື້" for a Type header (blank parts = not set).
function typePlanText(typeId) {
  const r = ruleOf("type", typeId);
  const parts = [];
  if (r?.min_qty != null) parts.push(`${t("replen.min")} ${num(r.min_qty)}`);
  if (r?.lead_time_days != null) parts.push(`${t("replen.lead")} ${num(r.lead_time_days)} ${t("replen.d")}`);
  return parts.join(" · ");
}

function skuRow(s) {
  const p = planOf(s);
  const planText = fmtPlanLine(p.min, p.lead);
  const subtitle = [skuSizeLabel(s), planText].filter(Boolean).join(" · ");
  const st = statusBySku.get(s.sku_id);
  const chip = st ? reorderChip({ status: st.status, short_by: st.shortBy, eta: st.order?.eta }) : null;
  const badge = chip ? `<span class="status-pill mt-0.5 inline-flex px-1.5 py-0 text-[10px] font-bold ${chip.cls}">${escapeHtml(chip.text)}</span>` : "";
  return `
    <div class="flex items-center gap-2.5 px-4 py-3">
      <span class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-600">${icon(s.icon, "h-4 w-4")}</span>
      <${isViewOnly(state.user) ? "div" : `button data-edit-sku="${s.sku_id}"`} class="min-w-0 flex-1 text-left">
        <span lang="lo" class="lao block truncate text-xs font-bold text-gray-900">${escapeHtml(productName(s.name_en, s.name_lo))}</span>
        ${s.detail ? `<span lang="lo" class="lao block truncate text-[10px] text-gray-500">${escapeHtml(s.detail)}</span>` : ""}
        <span class="block text-[10px] text-gray-500">${escapeHtml(subtitle)}${s.active ? "" : ` · ${t("settings.inactiveLabel")}`}${s.carried === false ? ` · ${t("settings.notCarried")}` : ""}</span>
        ${badge}
      </${isViewOnly(state.user) ? "div" : "button"}>
      ${canEditBranch() && s.carried !== null && s.carried !== undefined ? toggleSwitch(s.carried, `data-carried-sku="${s.sku_id}" aria-label="${escapeHtml(t("settings.carried"))}"`) : ""}
    </div>`;
}

// A SKU's own numbers in the branch: from GET /skus (plan) or a rule row.
const ownMin = (o) => (o ? o.min ?? o.min_qty ?? null : null);
const ownLead = (o) => (o ? o.lead ?? o.lead_time_days ?? null : null);

// Blank = null (inherit). undefined when the text is not a number >= 0.
function readNumber(input) {
  const v = input.value.trim();
  if (v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

// Whole pieces only for the minimum.
function readWhole(input) {
  const n = readNumber(input);
  return n == null ? n : Number.isInteger(n) ? n : undefined;
}

const planInputs = (prefix, min, lead, placeholders) => `
    <div class="mt-3 grid grid-cols-2 gap-2">
      <div class="min-w-0">
        <label for="${prefix}-min" class="mb-1.5 block text-xs font-bold text-gray-600">${t("settings.minStockLabel")}</label>
        <input id="${prefix}-min" type="number" min="0" step="1" inputmode="numeric" value="${min ?? ""}" placeholder="${escapeHtml(placeholders.min)}" class="input-filled" />
      </div>
      <div class="min-w-0">
        <label for="${prefix}-lead" class="mb-1.5 block text-xs font-bold text-gray-600">${t("settings.leadTimeLabel")}</label>
        <input id="${prefix}-lead" type="number" min="0" step="any" inputmode="decimal" value="${lead ?? ""}" placeholder="${escapeHtml(placeholders.lead)}" class="input-filled" />
      </div>
    </div>
    <p class="mt-1 text-[11px] leading-snug text-gray-500">${t("settings.minStockHint")}</p>`;

// One Type: the values typed apply to every SKU in it (each SKU's own value of
// that field is replaced). A field left blank is not changed.
function openTypePlanSheet(group, skus, body) {
  const r = ruleOf("type", group.typeId);
  const count = skus.filter((s) => s.active && s.type_id === group.typeId).length;
  openSheet(
    `
    <p class="text-xs text-gray-600">${escapeHtml(tf("settings.typeSetAllHint", { n: count }))}</p>
    ${planInputs("tp", r?.min_qty != null ? num(r.min_qty) : "", r?.lead_time_days != null ? num(r.lead_time_days) : "", { min: t("replen.noMin"), lead: num(plan.config.defaultLeadTimeDays) })}
    ${allBranchesBox("tp")}
    <button id="tp-save" class="btn-primary mt-4 w-full">${escapeHtml(tf("settings.typeApply", { n: count }))}</button>`,
    {
      title: `${t("settings.typeSetAll")} · ${escapeHtml(typeLabel(group.type))}`,
      onMount: (sheet) => {
        sheet.querySelector("#tp-save").addEventListener("click", async (e) => {
          const min = readWhole(sheet.querySelector("#tp-min"));
          const lead = readNumber(sheet.querySelector("#tp-lead"));
          if (min === undefined || lead === undefined) return toast(t("err.BAD_RULE"), "error");
          if (min === null && lead === null) return toast(t("replen.needValue"), "error");
          e.target.disabled = true;
          try {
            await api.bulkRule({ scope: "type", key: group.typeId, minQty: min, leadTimeDays: lead, ...branchTarget(sheet, "tp") });
          } catch (err) {
            e.target.disabled = false;
            throw err;
          }
          closeSheet();
          toast(t("replen.saved"), "success");
          renderSkuTab(body);
        });
      },
    }
  );
}

// Admin only: "apply to every branch" under the min stock + lead time fields.
const allBranchesBox = (prefix) =>
  isAdmin(state.user)
    ? `<label class="mt-2 flex items-center gap-2 text-xs font-semibold text-gray-700"><input id="${prefix}-all-branches" type="checkbox" class="h-4 w-4" /> ${t("settings.applyAllBranches")}</label>`
    : "";
// Where a planning write goes: the branch shown, or every branch (admin box ticked).
const branchTarget = (sheet, prefix) => (sheet.querySelector(`#${prefix}-all-branches`)?.checked ? { allBranches: true } : { branchId: skuBranch() });

function openSkuForm(existing, activeTypes, activeWeights, allTypes, allWeights, body) {
  if (!activeTypes.length || !skuUnits.some((u) => u.active)) return toast(t("settings.needTypeAndUnit"), "error");
  // A staff / manager editing an existing SKU changes only their branch's numbers.
  const catalogueLocked = !!existing && !canEditCatalogue();
  const lock = catalogueLocked ? "disabled" : "";
  // Editing a SKU whose current Type/Weight was since deactivated: keep it
  // selectable so saving the name doesn't silently reassign it.
  const typeOptions = existing && existing.type_id && !activeTypes.some((ty) => ty.type_id === existing.type_id)
    ? [...activeTypes, allTypes.find((ty) => ty.type_id === existing.type_id)].filter(Boolean)
    : activeTypes;
  // The size's parts; a size from before units were set up is split from its grams.
  const existingSize = existing?.weight_id ? allWeights.find((w) => w.weight_id === existing.weight_id) : null;
  let startParts = partsOfSize(existingSize);
  if (existing && !startParts.length && Number(existing.std_gram_weight) > 0) {
    const split = splitWeight(existing.std_gram_weight);
    if (Number(split.amount) > 0) startParts = [{ unit: split.unit, qty: Number(split.amount) }];
  }
  const own = existing ? existing.plan ?? ruleOf("sku", existing.sku_id) : null;
  // What a blank field falls back to, for the chosen Type.
  const placeholdersFor = (typeId) => {
    const tr = typeId ? ruleOf("type", typeId) : null;
    return {
      min: tr?.min_qty != null ? num(tr.min_qty) : t("replen.noMin"),
      lead: num(tr?.lead_time_days ?? plan.config.defaultLeadTimeDays),
    };
  };

  openSheet(
    `
    <label for="new-sku-name" class="mb-1.5 block text-xs font-bold text-gray-600">${t("settings.skuNameLabel")}</label>
    <input id="new-sku-name" type="text" maxlength="120" lang="lo" ${lock} value="${existing ? escapeHtml(productName(existing.name_en, existing.name_lo)) : ""}" class="input-filled lao" />
    <p class="mt-1 text-[11px] text-gray-500">${t("settings.skuNameHint")}</p>
    <label for="new-sku-detail" class="mb-1.5 mt-3 block text-xs font-bold text-gray-600">${t("settings.skuDetailLabel")}</label>
    <input id="new-sku-detail" type="text" maxlength="200" lang="lo" ${lock} value="${existing?.detail ? escapeHtml(existing.detail) : ""}" placeholder="${escapeHtml(t("settings.skuDetailPlaceholder"))}" class="input-filled lao" />
    ${canEditCatalogue() ? `<label class="flex min-h-[44px] items-center gap-2"><input id="sku-no-weight" type="checkbox" ${existing && !existing.weight_id && !existing.std_gram_weight ? 'checked':''}>${t('settings.noWeight')}</label>` : ''}
    <div id="sku-size-wrap" class="mt-3">${sizeBuilderHtml("new-sku")}</div>
    <label for="new-sku-type" class="mb-1.5 mt-3 block text-xs font-bold text-gray-600">${t("settings.skuTypeLabel")}</label>
    <select id="new-sku-type" lang="lo" ${lock} class="input-filled">
      ${typeOptions.map((ty) => `<option value="${ty.type_id}" ${existing?.type_id === ty.type_id ? "selected" : ""}>${escapeHtml(typeLabel(ty))}</option>`).join("")}
    </select>
    ${planInputs("new-sku", ownMin(own) != null ? num(ownMin(own)) : "", ownLead(own) != null ? num(ownLead(own)) : "", placeholdersFor(existing?.type_id ?? typeOptions[0]?.type_id))}
    <p class="mt-1.5 text-[11px] text-gray-500">${t("settings.planHint")}</p>
    ${allBranchesBox("new-sku")}
    ${
      existing && canEditCatalogue()
        ? `<label class="mt-3 flex items-center gap-2 text-xs font-semibold text-gray-700"><input id="new-sku-active" type="checkbox" class="h-4 w-4" ${existing.active ? "checked" : ""} /> ${t("settings.activeLabel")}</label>`
        : ""
    }
    <button id="save-sku" class="btn-primary mt-4 w-full">${t("settings.saveSku")}</button>
  `,
    {
      title: existing ? escapeHtml(skuLabel(existing)) : t("settings.addSku"),
      onMount: (sheetBody) => {
        const typeSel = sheetBody.querySelector("#new-sku-type");
        const nameEl = sheetBody.querySelector("#new-sku-name");
        const size = mountSizeBuilder(sheetBody, "new-sku", skuUnits, { start: startParts, disabled: catalogueLocked, nameOf: () => nameEl.value });
        nameEl.addEventListener("input", size.refresh);
        const none = sheetBody.querySelector('#sku-no-weight');
        const toggleSize = () => { sheetBody.querySelector('#sku-size-wrap').hidden = !!none?.checked; };
        none?.addEventListener('change',toggleSize);
        toggleSize();
        typeSel.addEventListener("change", () => {
          const ph = placeholdersFor(typeSel.value);
          sheetBody.querySelector("#new-sku-min").placeholder = ph.min;
          sheetBody.querySelector("#new-sku-lead").placeholder = ph.lead;
        });
        sheetBody.querySelector("#save-sku").addEventListener("click", async (e) => {
          const name = sheetBody.querySelector("#new-sku-name").value.trim();
          if (!name) return toast(t("stock.needSkuName"), "error");
          const min = readWhole(sheetBody.querySelector("#new-sku-min"));
          const lead = readNumber(sheetBody.querySelector("#new-sku-lead"));
          if (min === undefined || lead === undefined) return toast(t("err.BAD_RULE"), "error");
          const planPart = { min_qty: min, lead_time_days: lead, ...branchTarget(sheetBody, "new-sku") };
          const parts = catalogueLocked || none?.checked ? null : size.read();
          if (!catalogueLocked && !none?.checked && !parts) return;
          const payload = catalogueLocked
            ? planPart
            : {
                name,
                detail: sheetBody.querySelector("#new-sku-detail").value.trim(),
                type_id: typeSel.value,
                ...(none?.checked ? {noWeight:true} : {size:parts}),
                ...planPart,
                ...(existing && sheetBody.querySelector("#new-sku-active") ? { active: sheetBody.querySelector("#new-sku-active").checked } : {}),
              };
          e.target.disabled = true;
          try {
            if (existing) await api.updateSku(existing.sku_id, payload);
            else await api.createSku(payload);
          } catch (err) {
            e.target.disabled = false;
            throw err;
          }
          closeSheet();
          toast(t("settings.saveSku"), "success");
          renderSkuTab(body);
        });
      },
    }
  );
}

// --- Excel import / export: every row is checked first (a preview), one bad
// row imports nothing; nothing is ever deleted. ---

function openImportSheet(body) {
  const admin = isAdmin(state.user);
  const startBranch = skuBranch();
  openSheet(
    `
    <p class="text-xs text-gray-600">${t("settings.importIntro")}</p>
    ${
      admin
        ? `<label for="xl-branch" class="mb-1.5 mt-3 block text-xs font-bold text-gray-600">${t("settings.branchPick")}</label>
      <select id="xl-branch" lang="lo" class="input-filled text-xs">
        ${branchList().map((b) => `<option value="${escapeHtml(b.branch_id)}" ${b.branch_id === startBranch ? "selected" : ""}>${escapeHtml(productName(b.name_en, b.name_lo))}</option>`).join("")}
        <option value="all">${t("settings.importBranchAll")}</option>
      </select>`
        : ""
    }
    <div class="mt-3 grid grid-cols-2 gap-2">
      <button id="xl-export" class="btn-secondary py-2 text-xs">${t("settings.exportXlsx")}</button>
      <button id="xl-template" class="btn-secondary py-2 text-xs">${t("settings.importTemplate")}</button>
    </div>
    <label for="xl-file" class="mb-1.5 mt-4 block text-xs font-bold text-gray-600">${t("settings.importChoose")}</label>
    <input id="xl-file" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" class="input-filled text-xs" />
    <div id="xl-result" class="mt-3" role="status"></div>
    <button id="xl-submit" class="btn-primary mt-4 w-full" disabled>${t("settings.importConfirm")}</button>
  `,
    {
      title: t("settings.importExport"),
      onMount: (sheetBody) => {
        let rows = [];
        let fileName = "";
        const result = sheetBody.querySelector("#xl-result");
        const submit = sheetBody.querySelector("#xl-submit");
        const branchOf = () => (admin ? sheetBody.querySelector("#xl-branch").value : skuBranch());
        const showErrors = (errors) => {
          result.innerHTML = `
            <div class="rounded-xl bg-danger-bg px-3.5 py-3 text-xs font-semibold text-danger" role="alert">
              <div class="font-extrabold">${t("settings.importNothing")}</div>
              <ul class="mt-1 list-disc pl-4">${errors
                .slice(0, 30)
                .map((e) => `<li>${t("settings.importLine")} ${e.line}: ${escapeHtml(e.error)}</li>`)
                .join("")}</ul>
            </div>`;
        };
        const showPreview = (p) => {
          const lines = [...new Set(p.ignored.map((x) => x.line))];
          const clearedLines = [...new Set((p.cleared ?? []).map((x) => x.line))];
          result.innerHTML = `
            <div class="rounded-xl bg-gray-50 px-3.5 py-2.5 text-xs font-semibold text-gray-700">
              ${escapeHtml(tf("settings.importPreview", { created: fmtInt(p.created), updated: fmtInt(p.updated), unchanged: fmtInt(p.unchanged) }))}
              ${lines.length ? `<div class="mt-1 text-warning">${escapeHtml(tf("settings.importIgnored", { lines: lines.slice(0, 30).join(", ") }))}</div>` : ""}
              ${clearedLines.length ? `<div class="mt-1 text-danger">${escapeHtml(tf("settings.importCleared", { n: fmtInt(p.cleared.length), lines: clearedLines.slice(0, 30).join(", ") }))}</div>` : ""}
            </div>`;
        };
        const reset = () => {
          rows = [];
          submit.disabled = true;
          result.innerHTML = "";
        };
        sheetBody.querySelector("#xl-branch")?.addEventListener("change", () => {
          reset();
          sheetBody.querySelector("#xl-file").value = "";
        });

        // Export = the branch's SKUs as they are now; template = the header row only.
        const download = async (withData, btn) => {
          btn.disabled = true;
          try {
            const branch = branchOf();
            const [XLSX, data] = await Promise.all([loadXlsx(), withData ? api.exportSkus(branch) : Promise.resolve({ rows: [] })]);
            const ws = XLSX.utils.aoa_to_sheet(exportRowsToSheet(data.rows, weightLabel));
            ws["!cols"] = [12, 30, 16, 14, 14, 14, 10, 14].map((wch) => ({ wch }));
            const wb = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(wb, ws, "SKU");
            const stamp = state.meta?.today ?? new Date().toISOString().slice(0, 10);
            XLSX.writeFile(wb, withData ? `kpv-sku-${branch}-${stamp}.xlsx` : "kpv-sku-template.xlsx");
          } finally {
            btn.disabled = false;
          }
        };
        sheetBody.querySelector("#xl-export").addEventListener("click", (e) => download(true, e.currentTarget));
        sheetBody.querySelector("#xl-template").addEventListener("click", (e) => download(false, e.currentTarget));

        // Reading a file previews it at once (dryRun); Confirm writes it.
        sheetBody.querySelector("#xl-file").addEventListener("change", async (e) => {
          reset();
          const file = e.target.files[0];
          if (!file) return;
          fileName = file.name;
          const XLSX = await loadXlsx();
          let aoa;
          let firstRow = 1;
          try {
            const wb = XLSX.read(await file.arrayBuffer());
            const ws = wb.Sheets[wb.SheetNames[0]];
            // Keep blank rows and note where the used range starts, so error lines match Excel's row numbers.
            firstRow = ws["!ref"] ? XLSX.utils.decode_range(ws["!ref"]).s.r + 1 : 1;
            aoa = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null, blankrows: true });
          } catch {
            return showErrors([{ line: 1, error: t("settings.importUnreadable") }]);
          }
          const parsed = sheetRowsToImport(aoa, firstRow);
          if (parsed.error) return showErrors([{ line: 1, error: parsed.error }]);
          if (parsed.rows.length === 0) return showErrors([{ line: 1, error: t("err.EMPTY_IMPORT") }]);
          try {
            const preview = await api.importSkus({ branchId: branchOf(), fileName, rows: parsed.rows, dryRun: true });
            rows = parsed.rows;
            showPreview(preview);
            submit.disabled = false;
          } catch (err) {
            if (err.code === "IMPORT_INVALID") return showErrors(err.data.errors);
            throw err;
          }
        });

        submit.addEventListener("click", async () => {
          submit.disabled = true;
          try {
            const done = await api.importSkus({ branchId: branchOf(), fileName, rows, dryRun: false });
            closeSheet();
            toast(`${fmtInt(done.created + done.updated)} ${t("settings.importDone")}`, "success");
            renderSkuTab(body);
          } catch (err) {
            if (err.code === "IMPORT_INVALID") return showErrors(err.data.errors);
            submit.disabled = false;
            throw err;
          }
        });
      },
    }
  );
}
