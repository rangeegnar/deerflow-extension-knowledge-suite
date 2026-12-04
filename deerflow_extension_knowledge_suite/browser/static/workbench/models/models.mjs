import { definiteWriteRejection, enc } from "../shared/transport.mjs";
import { items } from "../shared/ui.mjs";

const TYPES = ["KnowledgeQA", "Embedding", "Rerank"];
const testKinds = { KnowledgeQA: "text", Embedding: "embedding", Rerank: "rerank" };
const credentialFields = ["api_key", "app_secret"];
const canEdit = model => TYPES.includes(model?.type) && typeof model.id === "string" && !!model.id &&
  model.is_builtin === false && model.source === "remote" && model.configuration_editable !== false &&
  typeof model.parameters?.base_url === "string" && !!model.parameters.base_url;
const keyPath = id => "/models/" + enc(id);
const modelLabel = model => model.display_name || model.name || "";
const providerId = row => row?.id ?? row?.provider ?? row?.value ?? row?.name;
// Provider catalogs use native frontend slugs; model writes use the platform enum.
const catalogType = new Map([
  ["chat", "KnowledgeQA"], ["knowledgeqa", "KnowledgeQA"],
  ["embedding", "Embedding"], ["rerank", "Rerank"],
]);
function supportsProviderType(provider, type) {
  const advertised = provider.modelTypes;
  return !Array.isArray(advertised) || !advertised.length || advertised.some(value =>
    typeof value === "string" && catalogType.get(value.trim().toLowerCase()) === type);
}
function providerChoices(rows, type, locale) {
  return rows
    .filter(row => row && providerId(row) !== "weknoracloud" && supportsProviderType(row, type))
    .map(row => [providerId(row), row.labels?.[locale] ?? row.label ?? row.display_name ?? row.name ?? row.id ?? providerId(row)])
    .filter(([id, label]) => typeof id === "string" && id && typeof label === "string" && label);
}

export function modelChoice(u, form, name, label, models, type, current = "", required = false) {
  const choices = models.filter(row => row.type === type && row.id && (row.status === "active" || !row.status)).map(row => [row.id, modelLabel(row)]);
  if (current && !choices.some(([id]) => id === current)) choices.unshift([current, u.t("Current model (unavailable)", "当前模型（不可用）")]);
  choices.unshift(["", u.t("Select a model", "选择模型")]);
  return u.field(form, name, label, { kind: "select", choices, value: current ?? "", ...(required ? { required: "" } : {}) });
}

/** Admin model forms hold only freshly entered secrets, confined to the current dialog. */
export function mountModels(panel, u, signal, task) {
  const { el, t, button, field, api } = u;
  const editorKind = "drawer kb-model-dialog kb-model-editor";
  const editorOptions = { dismissOnBackdrop: true };
  const title = type => ({
    all: t("All models", "全部模型"),
    KnowledgeQA: t("Text models", "文本模型"), Embedding: t("Embedding models", "向量模型"), Rerank: t("Rerank models", "重排模型"),
  })[type];
  const locale = u.zh ? "zh-CN" : "en-US";
  const numbers = new Intl.NumberFormat(locale);
  const categories = ["all", ...TYPES];
  let selectedType = "all", query = "";
  const header = el("header", "", { class: "kb-header kb-model-header" });
  const heading = el("div", "", { class: "kb-model-title-block" });
  const titleLine = el("div", "", { class: "kb-model-title-line" });
  const help = el("details", "", { class: "kb-model-title-help" });
  help.append(el("summary", "?", { "aria-label": t("About model management", "关于模型管理") }),
    el("p", t("These are the WeKnora models used by knowledge bases. Testing calls the provider and may incur charges.",
      "这里管理知识库使用的 WeKnora 模型。测试会调用厂商并可能产生费用。"), { class: "kb-model-help-card" }));
  titleLine.append(el("h2", t("Model management", "模型管理")), help);
  heading.append(titleLine, el("p", t("Manage the text, embedding and reranking models used by your knowledge bases.",
    "管理知识库使用的文本、向量和重排模型。"), { class: "kb-muted" }));
  header.append(heading);
  function modelAction(label, kind, onClick, attrs = {}) {
    const action = button("", onClick, { "aria-label": label, ...attrs });
    action.append(el("span", "", { class: "kb-model-action-icon", "data-icon": kind, "aria-hidden": "true" }), el("span", label));
    return action;
  }
  const add = modelAction(t("New model", "新建模型"), "add", () => {
    if (!add.disabled && !signal.aborted) edit(null, add);
  }, { class: "kb-primary", "aria-describedby": "df-kb-model-load-status" });
  const note = el("p", "", { class: "kb-model-load-note", role: "status", id: "df-kb-model-load-status" });
  const retry = button(t("Retry model loading", "重新加载模型"), reload);
  const actions = el("div", "", { class: "kb-actions kb-model-header-actions" });
  actions.append(add, retry);
  header.append(actions);
  const panelId = "df-kb-model-panel";
  const toolbar = el("div", "", { class: "kb-model-toolbar" });
  const tabList = el("div", "", { class: "kb-model-tabs", role: "tablist", "aria-label": t("Model categories", "模型分类") });
  const list = el("div", "", { class: "kb-model-list", id: panelId, role: "tabpanel", tabindex: "0" });
  const tabs = new Map(categories.map((category, index) => {
    const tab = button("", () => selectType(category), {
      role: "tab", id: panelId + "-tab-" + category, "aria-controls": panelId, "data-model-type": category,
    });
    const count = el("span", "—", { class: "kb-model-count" });
    tab.append(el("span", "", { class: "kb-model-tab-icon", "data-kind": category, "aria-hidden": "true" }),
      el("span", title(category), { class: "kb-model-tab-label" }), count);
    u.listen(tab, "keydown", event => {
      const key = event.key;
      const target = key === "Home" ? 0 : key === "End" ? categories.length - 1 :
        key === "ArrowLeft" ? (index + categories.length - 1) % categories.length :
        key === "ArrowRight" ? (index + 1) % categories.length : null;
      if (target === null) return;
      event.preventDefault();
      selectType(categories[target]);
      tabs.get(categories[target]).tab.focus?.();
    }, signal);
    tabList.append(tab);
    return [category, { tab, count }];
  }));
  const searchSlot = el("div", "", { class: "kb-model-search" });
  const searchTitle = t("Search by model or provider", "按模型或厂商搜索");
  const search = field(searchSlot, "model_search", searchTitle, {
    type: "search", maxlength: "150", placeholder: t("Search models", "搜索模型"), "aria-label": searchTitle,
  });
  toolbar.append(tabList, searchSlot);
  u.listen(search, "input", () => {
    query = search.value.trim().toLocaleLowerCase(locale);
    draw();
  }, signal);
  const deleteStatus = el("p", "", { role: "status" });
  const deleteError = el("p", "", { role: "alert", class: "kb-error" });
  const reconcile = button(t("Refresh model list", "刷新模型列表"), reload);
  reconcile.hidden = true;
  panel.append(header, note, deleteStatus, deleteError, reconcile, toolbar, list);

  let deleting = false;
  const needsReadback = new Set();
  const deleteButtons = new Map();
  let providers = [], collection = [], availableTypes = [], loading = false, readModels = false, tenantDefault = "";
  updateTabs();
  async function load() {
    if (loading || deleting || signal.aborted) return;
    const retryHadFocus = retry.getRootNode?.()?.activeElement === retry;
    loading = true;
    for (const button of deleteButtons.values()) button.disabled = true;
    add.disabled = true;
    retry.disabled = true;
    note.textContent = t("Loading models and providers…", "正在加载模型和厂商…");
    // Model list and provider catalog are independent reads; one failure must not erase the other's successful result.
    // Tenant defaults label cards only; an unavailable settings route must not hide the registry.
    const [models, supported, retrieval] = await Promise.allSettled([
      api("/models", { signal }), api("/models/providers", { signal }), api("/retrieval/settings", { signal }),
    ]);
    loading = false;
    if (signal.aborted) return;
    if (models.status === "fulfilled") {
      collection = items(models.value).filter(row => row && TYPES.includes(row.type));
      readModels = true;
      if (needsReadback.size) {
        needsReadback.clear();
        deleteError.textContent = "";
        reconcile.hidden = true;
      }
    }
    providers = supported.status === "fulfilled" ? items(supported.value) : [];
    availableTypes = TYPES.filter(type => providerChoices(providers, type, locale).length);
    tenantDefault = retrieval.status === "fulfilled" ? savedRerankDefault(retrieval.value) ?? "" : "";
    retry.disabled = false;
    retry.hidden = false;
    if (supported.status === "rejected" && models.status === "rejected") {
      note.textContent = t("Could not load model providers or models. Retry after checking the management connection.", "无法加载模型和厂商。请检查管理连接后重试。");
    } else if (supported.status === "rejected") {
      note.textContent = t("Could not load model providers. Retry before creating a model.", "无法加载厂商。请重新加载后再新建模型。");
    } else if (models.status === "rejected") {
      note.textContent = t("Could not load models. Retry before creating a model.", "无法加载模型。请重新加载后再新建模型。");
    } else if (!availableTypes.length) {
      note.textContent = t("No supported model providers are available. Check the provider configuration and retry.", "没有可用的模型厂商。请检查厂商配置后重试。");
    } else {
      note.textContent = "";
      add.disabled = false;
      retry.hidden = true;
      if (retryHadFocus) add.focus?.();
    }
    if (readModels) draw();
  }
  function reload() { void task(load); }
  function savedRerankDefault(value) {
    if (!/^[a-f0-9]{64}$/.test(value?.revision ?? "") || !value?.config ||
        typeof value.config !== "object" || Array.isArray(value.config)) return null;
    const id = value.config.rerank_model_id;
    return id === undefined ? "" : typeof id === "string" ? id : null;
  }

  add.disabled = true;
  function selectType(category) {
    if (signal.aborted) return;
    selectedType = category;
    draw();
  }
  function updateTabs() {
    for (const [category, { tab, count }] of tabs) {
      const selected = selectedType === category;
      tab.setAttribute("aria-selected", selected ? "true" : "false");
      tab.setAttribute("tabindex", selected ? "0" : "-1");
      const total = category === "all" ? collection.length : collection.filter(row => row.type === category).length;
      count.textContent = readModels ? numbers.format(total) : "—";
    }
    list.setAttribute("aria-labelledby", panelId + "-tab-" + selectedType);
  }
  function providerLabel(model) {
    const id = model.parameters?.provider;
    if (typeof id !== "string" || !id) return "";
    const provider = providers.find(row => providerId(row) === id);
    return [provider?.labels?.[locale], provider?.label, provider?.display_name, provider?.name].find(value => typeof value === "string" && value.trim()) ?? id;
  }
  function matches(model) {
    return !query || [modelLabel(model), model.name, model.parameters?.provider, providerLabel(model)]
      .filter(value => typeof value === "string")
      .some(value => value.toLocaleLowerCase(locale).includes(query));
  }
  function visibleModelNumber(...values) {
    const known = values.find(value => Number.isSafeInteger(value) && value > 0);
    return known === undefined ? "" : numbers.format(known);
  }
  function cardContent(model) {
    const content = el("div", "", { class: "kb-model-card-content" });
    const icon = el("span", "", { class: "kb-model-icon", "data-kind": model.type, "aria-hidden": "true" });
    content.append(icon);
    const details = el("div", "", { class: "kb-model-card-details" });
    const modelHeading = el("div", "", { class: "kb-model-heading" });
    const status = {
      active: t("Active", "可用"),
      inactive: t("Inactive", "未启用"),
      downloading: t("Downloading", "下载中"),
      download_failed: t("Download failed", "下载失败"),
      failed: t("Failed", "失败"),
    };
    const state = typeof model.status === "string" && Object.hasOwn(status, model.status) ? model.status : "unknown";
    const display = modelLabel(model) || t("Unnamed model", "未命名模型");
    const nativeName = typeof model.name === "string" && model.name && model.name !== display ? model.name : "";
    const statusText = status[state] ?? t("Unknown status", "状态未知");
    const statusMark = el("span", "", { class: "kb-model-status", "data-status": state, title: statusText });
    statusMark.append(el("span", statusText, { class: "kb-model-sr-only" }));
    modelHeading.append(el("strong", display, { title: nativeName ? display + " · " + nativeName : display }), statusMark);
    if (nativeName) modelHeading.append(el("span", nativeName, { class: "kb-model-sr-only" }));
    if (model.type === "Rerank" && model.id === tenantDefault) {
      modelHeading.append(el("span", t("Tenant default", "租户默认"), { class: "kb-model-default",
        title: t("The model saved as the WeKnora tenant default, not a chat execution result.", "WeKnora 租户当前指定的默认模型，不代表聊天执行结果。") }));
    }
    details.append(modelHeading);
    const meta = el("dl", "", { class: "kb-model-meta" });
    const entries = [
      ["provider", t("Provider", "厂商"), providerLabel(model), ""],
      ["dimension", t("Embedding dimension", "向量维度"), model.type === "Embedding" ?
        visibleModelNumber(model.parameters?.embedding_parameters?.dimension) : "", t("dim", "维")],
      ["context", t("Context window", "上下文长度"), model.type === "KnowledgeQA" ?
        visibleModelNumber(model.parameters?.context_window, model.capabilities?.context_window) : "", t("ctx", "上下文")],
    ].filter(([, , value]) => value);
    for (const [kind, label, value, unit] of entries) {
      const entry = el("div", "", { class: "kb-model-meta-part", "data-meta": kind });
      const detailValue = el("dd", kind === "provider" ? "" : value, { title: label + ": " + value });
      if (kind === "provider") {
        const short = u.zh && ["generic", "custom"].includes(model.parameters?.provider);
        detailValue.append(el("span", "</>", { class: "kb-model-provider-code", "aria-hidden": "true" }),
          el("span", value, { class: short ? "kb-model-provider-name kb-model-sr-only" : "kb-model-provider-name" }));
        // Only the card's visual alias changes; search, field labels and the
        // card's accessible name keep the full provider name.
        if (short) detailValue.append(el("span", "", { class: "kb-model-provider-alias", "data-short-provider": "自定义", "aria-hidden": "true" }));
      }
      if (unit) detailValue.append(el("span", unit, { class: "kb-model-unit", "aria-hidden": "true" }));
      entry.append(el("dt", label, { class: "kb-model-sr-only" }), detailValue);
      meta.append(entry);
    }
    if (entries.length) details.append(meta);
    content.append(details);
    return content;
  }
  function draw() {
    updateTabs();
    list.replaceChildren();
    deleteButtons.clear();
    if (!readModels) return;
    const types = selectedType === "all" ? TYPES : [selectedType];
    const visible = collection.filter(model => types.includes(model.type) && matches(model));
    if (query && !visible.length) {
      list.append(el("p", t("No matching models.", "没有匹配的模型。"), { class: "kb-model-empty", role: "status" }));
      return;
    }
    // One catalogue grid, like the native All view. A type tab filters this
    // same grid; it also supplies the create drawer's initial type.
    const section = el("section", "", { class: "kb-model-group", "aria-label": title(selectedType) });
    for (const model of visible) {
      const row = el("article", "", { class: "kb-model" });
      row.append(cardContent(model));
      const label = modelLabel(model) || title(model.type);
      if (canEdit(model)) {
        const editCard = button("", () => openEditor(model, editCard), {
          class: "kb-model-card-edit", "aria-label": t("Edit model: ", "编辑模型：") + label,
        });
        row.append(editCard);
      }
      if (model.is_builtin === true) {
        const builtIn = t("Built-in model", "内置模型");
        const lock = el("span", "", { class: "kb-model-lock", title: builtIn });
        lock.append(el("span", "", { class: "kb-model-lock-icon", "aria-hidden": "true" }), el("span", builtIn, { class: "kb-model-sr-only" }));
        row.append(lock);
      } else if (model.is_builtin === false && model.id) {
        const tools = el("div", "", { class: "kb-model-card-actions" });
        const menu = el("details", "", { class: "kb-model-menu" });
        const trigger = el("summary", "⋯", { "aria-label": t("Model actions: ", "模型操作：") + label });
        const actions = el("div", "", { class: "kb-model-menu-actions" });
        const choose = (label, action, attrs) => button(label, () => {
          menu.open = false;
          return action(trigger);
        }, attrs);
        if (canEdit(model)) actions.append(choose(t("Edit", "编辑"), origin => openEditor(model, origin)));
        if (model.source === "remote") actions.append(choose(t("Credentials", "凭据"), origin => credentials(model, origin)));
        const deleteLabel = t("Delete model: ", "删除模型：") + label;
        const remove = button("", () => { menu.open = false; void deleteModel(model, remove); }, {
          class: "kb-model-card-delete", "aria-label": deleteLabel, title: deleteLabel,
        });
        remove.disabled = loading || deleting || needsReadback.has(model.id);
        deleteButtons.set(model.id, remove);
        // Keep a nonempty overflow for any mutable row; actions are siblings
        // of the card button, so neither mouse nor keyboard can invoke both.
        if (actions.children.length) {
          menu.append(trigger, actions);
          tools.append(menu);
        }
        tools.append(remove);
        row.append(tools);
      }
      section.append(row);
    }
    const canAddHere = !query && !add.disabled && (selectedType === "all" || availableTypes.includes(selectedType));
    if (canAddHere) {
      const addCard = button(t("Add model", "添加模型"), () => {
        if (!add.disabled) edit(null, addCard, selectedType);
      }, { class: "kb-model-add-card" });
      addCard.append(el("span", "", { class: "kb-model-add-marker", "aria-hidden": "true" }));
      section.append(addCard);
    } else if (!visible.length) {
      section.append(el("p", selectedType === "all" ? t("No saved models.", "暂无已保存模型。") :
        t("No models in this category.", "此分类下暂无模型。"), { class: "kb-model-empty" }));
    }
    list.append(section);
  }
  function openEditor(model, trigger) {
    if (!canEdit(model) || signal.aborted) return;
    const dialog = u.dialog(t("Edit model", "编辑模型"), trigger, editorKind, editorOptions);
    const loading = el("p", t("Loading model…", "正在读取模型…"), { class: "kb-muted", role: "status" });
    dialog.panel.append(loading);
    void dialog.run(async () => {
      const current = await api(keyPath(model.id), { signal: dialog.signal });
      if (dialog.signal.aborted) return;
      dialog.panel.replaceChildren();
      if (current?.id !== model.id || !canEdit(current)) {
        dialog.error.textContent = t("This model’s configuration cannot be edited here. Reload the model list.", "此模型的配置不能在这里编辑，请重新加载模型列表。");
        return;
      }
      edit(current, trigger, selectedType, dialog);
    }).finally(() => loading.remove?.());
  }
  function edit(model, trigger, initialType = selectedType, opened) {
    const isNew = !model;
    if (isNew && !availableTypes.length) return;
    const dialog = opened ?? u.dialog(t("New model", "新建模型"), trigger, editorKind, editorOptions);
    let describeType = () => {};
    if (dialog.header && dialog.heading) {
      const identity = el("div", "", { class: "kb-model-editor-identity" });
      const icon = el("span", "", { class: "kb-model-icon", "data-kind": model?.type ?? "KnowledgeQA", "aria-hidden": "true" });
      const text = el("div");
      const subtitle = el("p", "", { class: "kb-muted" });
      text.append(dialog.heading, subtitle);
      identity.append(icon, text);
      dialog.header.replaceChildren(identity);
      describeType = kind => {
        icon.setAttribute("data-kind", kind);
        subtitle.textContent = ({
          KnowledgeQA: t("Configure a text model for knowledge bases.", "配置知识库使用的文本模型。"),
          Embedding: t("Configure a model that generates vectors for knowledge bases.", "配置用于生成知识库向量的模型。"),
          Rerank: t("Configure a model that reranks search results.", "配置用于结果重排序的模型。"),
        })[kind];
      };
      const descriptionType = isNew ? (availableTypes.includes(initialType) ? initialType : availableTypes[0]) : model.type;
      describeType(descriptionType);
    }
    const p = model?.parameters ?? {};
    const form = dialog.form(t("Save and close", "保存并关闭"), async () => {
      if (isNew && !endpoint.value.trim()) {
        form.submit.disabled = false;
        dialog.error.textContent = t("Enter the service URL before creating a model.", "请先填写服务地址，再新建模型。");
        endpoint.focus?.();
        return;
      }
      if (isNew && type.value === "Embedding" && (!Number.isInteger(num(dim)) || num(dim) < 128 || num(dim) > 4096)) {
        form.submit.disabled = false;
        dialog.error.textContent = t("Enter an embedding dimension from 128 to 4096.", "请输入 128 至 4096 的整数维度。");
        dim.focus?.();
        return;
      }
      if (!checkCompat()) {
        form.submit.disabled = false;
        return;
      }
      const data = payload(isNew);
      if (type.value === "KnowledgeQA" && num(maxContext) && num(maxOutput) > num(maxContext)) {
        form.submit.disabled = false;
        dialog.error.textContent = t("Output tokens cannot exceed the context window.", "最大输出 Token 不能超过上下文长度。");
        return;
      }
      // Do not lock the form before validation: invalid inputs must be
      // focusable, especially when the Advanced panel has to open.
      form.form.inert = true;
      try {
        await api(isNew ? "/models" : keyPath(model.id), { method: isNew ? "POST" : "PUT", data, signal: dialog.signal });
        if (dialog.signal.aborted || signal.aborted) return;
        await dialog.close();
        if (!signal.aborted) {
          // A reload replaces the card/button we just returned focus to.
          if (trigger.getRootNode?.()?.activeElement === trigger) list.focus?.();
          reload();
        }
      } finally {
        form.form.inert = false;
        clearSecrets();
      }
    });
    form.form.setAttribute("class", "kb-model-form");
    const fields = el("div", "", { class: "kb-model-form-content" });
    form.form.append(fields);
    function group(title, caption, key) {
      const part = el("fieldset", "", { class: "kb-model-field-section", ...(key ? { "data-model-section": key } : {}) });
      part.append(el("legend", title));
      if (caption) part.append(el("p", caption, { class: "kb-muted" }));
      fields.append(part);
      return part;
    }
    const initial = model?.type ?? (availableTypes.includes(initialType) ? initialType : availableTypes[0]);
    const type = el("select", "", { name: "type", hidden: "" });
    const editorTypes = isNew ? availableTypes : [initial];
    type.append(...editorTypes.map(kind => el("option", "", { value: kind })));
    type.value = initial;
    const kindButtons = new Map();
    if (isNew) {
      const identity = group(t("Model type", "模型类型"), null, "type");
      const types = el("div", "", { class: "kb-model-editor-types", role: "radiogroup", "aria-label": t("Model type", "模型类型") });
      for (const [index, kind] of editorTypes.entries()) {
        const label = ({
          KnowledgeQA: t("Text", "文本模型"), Embedding: t("Embedding", "向量模型"), Rerank: t("Rerank", "重排模型"),
        })[kind];
        const option = button("", () => chooseKind(kind), {
          class: "kb-model-editor-type", role: "radio", "aria-label": label,
        });
        option.append(el("span", "", { class: "kb-model-tab-icon", "data-kind": kind, "aria-hidden": "true" }), el("span", label));
        kindButtons.set(kind, option);
        types.append(option);
        u.listen(option, "keydown", event => {
          const n = editorTypes.length;
          const target = event.key === "Home" ? 0 : event.key === "End" ? n - 1 :
            ["ArrowLeft", "ArrowUp"].includes(event.key) ? (index + n - 1) % n :
              ["ArrowRight", "ArrowDown"].includes(event.key) ? (index + 1) % n : null;
          if (target === null) return;
          event.preventDefault();
          chooseKind(editorTypes[target]);
          kindButtons.get(editorTypes[target]).focus?.();
        }, dialog.signal);
      }
      identity.append(type, types);
    }
    function refreshKinds() {
      for (const [kind, option] of kindButtons) {
        const selected = kind === type.value;
        option.setAttribute("aria-checked", String(selected));
        option.setAttribute("tabindex", selected ? "0" : "-1");
      }
    }
    function chooseKind(kind) {
      if (kind === type.value || !kindButtons.has(kind)) return;
      type.value = kind;
      syncType();
      invalidateTest();
    }
    const origin = group(t("Model source", "模型来源"), null, "source");
    origin.append(el("span", "☁ API", { class: "kb-model-api-source" }));
    const access = group(t("Connection settings", "接入配置"), null, "connection");
    const vendor = field(access, "provider", t("Provider", "服务商"), { kind: "select", value: p.provider ?? "", required: "" });
    const providerInfo = el("p", "", { class: "kb-muted kb-model-provider-info" });
    access.append(providerInfo);
    function showProviders() {
      if (!isNew && !p.provider) {
        vendor.replaceChildren(el("option", t("Auto-detected by WeKnora", "由 WeKnora 自动识别"), { value: "" }));
        vendor.value = "";
        return;
      }
      const choices = providerChoices(providers, type.value, locale);
      const prior = vendor.value || p.provider;
      if (p.provider && !choices.some(([id]) => id === p.provider)) choices.unshift([p.provider, p.provider]);
      vendor.replaceChildren(...choices.map(([id,label]) => el("option", label, { value: id })));
      vendor.value = choices.some(([id]) => id === prior) ? prior : choices[0]?.[0] ?? "";
      showProviderInfo();
    }
    function showProviderInfo() {
      const match = providers.find(x => providerId(x) === vendor.value);
      const localized = match?.descriptions?.[u.zh ? "zh-CN" : "en-US"];
      providerInfo.textContent = typeof localized === "string" ? localized : typeof match?.description === "string" ? match.description : "";
    }
    vendor.disabled = !isNew;
    const name = field(access, "name", t("Model name", "模型名称"), {
      required: "", value: model?.name ?? "", maxlength: "100", autocomplete: "off", spellcheck: "false",
      "aria-describedby": "df-kb-model-name-hint",
    });
    const suggestions = el("datalist", "", { id: "df-kb-model-presets" });
    suggestions.hidden = true;
    const nameHint = el("small", "", { class: "kb-muted", id: "df-kb-model-name-hint" });
    access.append(suggestions, nameHint);
    function showModelSuggestions() {
      const rows = providers.find(row => providerId(row) === vendor.value)?.models;
      const models = Array.isArray(rows) ? rows.filter(row => row && typeof row.id === "string" && row.id &&
        (!row.type || catalogType.get(String(row.type).toLowerCase()) === type.value)).slice(0, 100) : [];
      suggestions.replaceChildren(...models.map(row => el("option", row.name || row.id, { value: row.id })));
      if (models.length) name.setAttribute("list", "df-kb-model-presets");
      else name.removeAttribute?.("list");
      nameHint.textContent = models.length ? t("Choose a model from the provider catalog or enter a custom model ID.",
        "可从厂商目录选择，也可直接输入自定义模型名。") : "";
    }
    const display = field(access, "display_name", t("Display name (optional)", "显示名称（选填）"), { value: model?.display_name ?? "", maxlength: "200",
      placeholder: t("e.g. Customer support model", "例如：客服问答模型"), "aria-describedby": "df-kb-model-display-hint" });
    access.append(el("small", t("Shown in the interface only. Requests use the model name above.", "仅用于界面显示，实际调用仍使用上面的模型名称。"),
      { class: "kb-muted", id: "df-kb-model-display-hint" }));
    const endpoint = field(access, "base_url", "Base URL", {
      type: "url", value: isNew ? "" : p.base_url ?? "", maxlength: "2048", ...(isNew ? { required: "" } : {}),
    });
    endpoint.disabled = !isNew;
    if (!isNew) access.append(el("small", t("To change the provider or Base URL, create a new model.", "如需更换服务商或 Base URL，请新建模型。"), { class: "kb-muted" }));
    // A required input must not live inside the default-collapsed advanced section.
    const dimensionSection = el("div", "", { class: "kb-model-dimension" });
    const dim = field(dimensionSection, "dimension", t("Embedding dimension", "向量维度"), {
      type: "number", min: "128", max: "4096", step: "1", value: p.embedding_parameters?.dimension ?? "",
      "aria-describedby": "df-kb-model-dimension-hint",
    });
    dimensionSection.append(el("small", isNew ? t("Enter the dimension output by the provider model (128–4096).", "填写厂商模型实际输出的维度（128–4096）。")
      : t("Dimension settings are locked to protect existing indexes. Create a new embedding model to change them.", "为保护现有索引，已锁定向量维度及覆盖设置。如需更改，请新建向量模型。"),
      { class: "kb-muted", id: "df-kb-model-dimension-hint" }));
    if (!isNew) {
      for (const key of credentialFields) {
        const configured = model.credentials?.[key]?.configured;
        if (key !== "api_key" && configured !== true) continue;
        const label = key === "api_key" ? "API Key" : t("Provider secret", "厂商密钥");
        const status = configured === true ? t("Configured", "已配置") :
          configured === false ? t("Not configured", "未配置") : t("Status unavailable", "状态不可用");
        const line = el("div", "", { class: "kb-model-credential-row" });
        const state = el("span", status, { "data-configured": String(configured === true) });
        const warning = el("p", "", { class: "kb-error", role: "alert" });
        line.append(state, button(t("Manage saved credentials", "管理已保存的凭据"), () => {
          if (form.submit.disabled) return;
          if (readCompat() === null || JSON.stringify(payload(false)) !== originalSettings) {
            warning.textContent = t("Save or discard the draft before managing saved credentials.",
              "请先保存或放弃草稿，再管理已存凭据。");
            return;
          }
          credentials(model, trigger);
        }, { "aria-label": t("Manage ", "管理") + label }));
        const block = el("div", "", { class: "kb-model-credential" });
        block.append(el("span", label), line, warning);
        access.append(block);
      }
    }
    const secret = isNew ? field(access, "api_key", t("API Key (optional)", "API Key（选填）"), {
      type: "password", autocomplete: "new-password", spellcheck: "false",
    }) : null;
    const credentialStatus = el("p", "", { role: "status", class: "kb-muted" });
    if (isNew) {
      access.append(el("small", t("Changing the Base URL, provider or model type clears the draft key. After testing, re-enter it before saving.",
        "更改 Base URL、厂商或模型类型会清空当前填写的密钥；测试后如需保存，请重新输入。"), { class: "kb-muted" }),
        credentialStatus);
    }
    const settings = group(t("Advanced settings", "高级选项"), null, "settings");
    const text = el("div", "", { class: "kb-model-option-group" });
    const embed = el("div", "", { class: "kb-model-option-group" });
    const common = el("div", "", { class: "kb-model-option-group" });
    const maxContext = field(text, "context_window", t("Context window", "上下文长度"), { type: "number", min: "1024", max: "5000000", value: p.context_window ?? "" });
    const maxOutput = field(text, "max_output_tokens", t("Maximum output tokens", "最大输出 Token"), { type: "number", min: "1", max: "1000000", value: p.max_output_tokens ?? "" });
    embed.append(dimensionSection);
    const adjustable = field(embed, "supports_dimension_override", t("Custom output dimension", "自定义输出维度"), {
      type: "checkbox", role: "switch", "aria-describedby": "df-kb-model-override-hint",
    });
    adjustable.checked = p.embedding_parameters?.supports_dimension_override === true;
    embed.append(el("small", t("Enable only when the provider supports the dimensions parameter.",
      "仅在确认厂商支持 dimensions 参数时开启。"), { class: "kb-muted", id: "df-kb-model-override-hint" }));
    const truncation = el("div");
    const truncate = field(truncation, "truncate_prompt_tokens", t("Input truncation tokens", "输入截断 Token"), { type: "number", min: "0", max: "100000", value: p.embedding_parameters?.truncate_prompt_tokens ?? "" });
    embed.append(truncation);
    const concurrency = field(common, "max_concurrency", t("Background concurrency limit", "后台并发上限"), {
      type: "number", min: "0", max: "1024", value: p.max_concurrency ?? "",
      placeholder: t("0 uses the global default", "0 表示使用全局默认"),
      "aria-describedby": "df-kb-model-concurrency-hint",
    });
    common.append(el("small", t("Limits background jobs such as indexing; does not affect interactive chats.",
      "限制入库等后台任务的并发，不影响交互式对话。"), { class: "kb-muted", id: "df-kb-model-concurrency-hint" }));
    settings.append(text, embed, common);
    const advanced = el("details", "", { class: "kb-model-advanced" });
    advanced.append(el("summary", t("Advanced", "高级")));
    const description = field(advanced, "description", t("Description", "描述"), { kind: "textarea", value: model?.description ?? "", maxlength: "2000" });
    const storedCompat = p.spec?.compat ?? {};
    const compat = field(advanced, "compat_json", t("Protocol compatibility override (JSON)", "协议兼容覆盖（JSON）"), {
      kind: "textarea", maxlength: "2048", rows: "4", spellcheck: "false",
      value: Object.keys(storedCompat).length ? JSON.stringify(storedCompat, null, 2) : "",
      "aria-describedby": "df-kb-model-compat-hint df-kb-model-compat-protocol df-kb-model-compat-index df-kb-model-compat-error",
    });
    const compatError = el("p", "", { role: "alert", class: "kb-error", id: "df-kb-model-compat-error" });
    const protocolHint = el("small", "", { class: "kb-muted", id: "df-kb-model-compat-protocol" });
    const indexHint = el("small", t("Changing truncation on an existing embedding model can make new vectors inconsistent with existing indexes. Plan a rebuild or use a new model.",
      "改动现有向量模型的截断设置可能使新旧向量不一致。请先规划重建索引，或使用新模型。"),
      { class: "kb-muted", id: "df-kb-model-compat-index" });
    advanced.append(el("small", t("Only supported protocol fields are saved. Leave blank to use defaults; clearing a saved value removes the override.",
      "仅保存受支持的协议字段。留空使用默认设置；清空已有内容会移除覆盖。"),
      { class: "kb-muted", id: "df-kb-model-compat-hint" }), protocolHint, indexHint, compatError);
    const compatExamples = {
      KnowledgeQA: '{"max_tokens_field":"max_completion_tokens"}',
      Embedding: '{"send_encoding_format":false}',
      Rerank: '{"accepts_truncate_prompt_tokens":false}',
    };
    function readCompat() {
      const input = compat.value.trim();
      if (!input) return {};
      try {
        if (input.length > 2048) return null;
        const parsed = JSON.parse(input);
        return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
      } catch { return null; }
    }
    function checkCompat() {
      if (readCompat() !== null) return true;
      advanced.open = true;
      compatError.textContent = t("Enter a valid JSON object, no more than 2,048 characters.", "请输入不超过 2048 字符的有效 JSON 对象。");
      compat.setAttribute("aria-invalid", "true");
      compat.focus?.();
      return false;
    }
    const stableCompat = value => JSON.stringify(Object.entries(value).sort(([left], [right]) => left.localeCompare(right)));
    const originalCompat = stableCompat(storedCompat);
    function draftSpec() {
      // The projected stored spec can pin a protocol different from the
      // catalog default. Replace only compat, including clearing it in drafts.
      const spec = { ...p.spec };
      delete spec.compat;
      const override = readCompat();
      if (override && Object.keys(override).length) spec.compat = override;
      return Object.keys(spec).length ? spec : undefined;
    }
    // The backend separately validates the allowlist for the model type.
    settings.append(advanced);
    function clearSecrets() { if (secret) secret.value = ""; }
    function showFields() {
      const embedding = type.value === "Embedding";
      const textModel = type.value === "KnowledgeQA";
      text.hidden = !textModel;
      embed.hidden = dimensionSection.hidden = !embedding;
      maxContext.disabled = maxOutput.disabled = !textModel;
      const protocol = p.spec?.api || model?.capabilities?.api;
      compat.setAttribute("placeholder", textModel && protocol && protocol !== "openai-completions" ? "" : compatExamples[type.value]);
      protocolHint.textContent = ({
        KnowledgeQA: t("The max_tokens_field example applies to Chat Completions, not all text protocols.",
          "max_tokens_field 示例用于 Chat Completions，不适用于所有文本协议。"),
        Embedding: t("Trial fields: send_encoding_format, accepts_truncate_prompt_tokens.",
          "试用字段：send_encoding_format、accepts_truncate_prompt_tokens。"),
        Rerank: t("Trial fields: send_top_n, accepts_truncate_prompt_tokens.",
          "试用字段：send_top_n、accepts_truncate_prompt_tokens。"),
      })[type.value];
      indexHint.hidden = isNew || !embedding;
      const permitsTruncation = embedding && (readCompat() ?? storedCompat).accepts_truncate_prompt_tokens !== false;
      truncation.hidden = truncate.disabled = !permitsTruncation;
      adjustable.disabled = !embedding || !isNew;
      common.hidden = concurrency.disabled = type.value === "Rerank";
      dim.required = isNew && embedding;
      dim.disabled = !isNew || !embedding;
    }
    showFields(); showProviders(); refreshKinds(); showModelSuggestions();
    u.listen(compat, "input", () => {
      compatError.textContent = "";
      compat.setAttribute("aria-invalid", "false");
      showFields();
    }, dialog.signal);
    // Draft secrets are bound to the chosen endpoint, provider and type.
    // Trimming follows the payload; a changed path on the same origin still
    // requires deliberate re-entry. No saved credential is touched.
    const bindingKey = () => JSON.stringify([endpoint.value.trim(), vendor.value, type.value]);
    let binding = bindingKey();
    function bindingChanged() {
      const next = bindingKey();
      if (next === binding) return;
      binding = next;
      if (secret?.value) {
        clearSecrets();
        credentialStatus.textContent = t("Draft credentials were cleared. Re-enter credentials for the changed connection if needed.",
          "已清空当前填写的凭据。如有需要，请为更改后的连接重新输入。");
      }
    }
    u.listen(endpoint, "input", bindingChanged, dialog.signal);
    u.listen(endpoint, "change", bindingChanged, dialog.signal);
    function syncType() {
      refreshKinds(); describeType(type.value); showFields(); showProviders(); showModelSuggestions(); bindingChanged();
    }
    u.listen(type, "change", syncType, dialog.signal);
    u.listen(vendor, "change", () => { showProviderInfo(); showModelSuggestions(); bindingChanged(); }, dialog.signal);
    if (secret) u.listen(secret, "input", () => { credentialStatus.textContent = ""; }, dialog.signal);
    const num = input => input.value === "" ? undefined : Number(input.value);
    function payload(withCredentials) {
      const parameters = {};
      const override = readCompat();
      if (override && stableCompat(override) !== originalCompat) parameters.spec = { compat: override };
      if (isNew && vendor.value) parameters.provider = vendor.value;
      if (isNew && endpoint.value.trim()) parameters.base_url = endpoint.value.trim();
      if (type.value !== "Rerank" && num(concurrency) !== undefined) parameters.max_concurrency = num(concurrency);
      if (type.value === "KnowledgeQA") {
        if (num(maxContext) !== undefined) parameters.context_window = num(maxContext);
        if (num(maxOutput) !== undefined) parameters.max_output_tokens = num(maxOutput);
      }
      if (type.value === "Embedding") {
        const settings = {};
        if (isNew && num(dim) !== undefined) settings.dimension = num(dim);
        if (!truncate.disabled && num(truncate) !== undefined) settings.truncate_prompt_tokens = num(truncate);
        if (isNew && adjustable.checked) settings.supports_dimension_override = true;
        if (Object.keys(settings).length) parameters.embedding_parameters = settings;
      }
      if (withCredentials && secret?.value.trim()) parameters.api_key = secret.value.trim();
      return { name: name.value.trim(), display_name: display.value.trim(), ...(isNew ? { type: type.value, source: "remote" } : {}), description: description.value.trim(), ...(isNew || Object.keys(parameters).length ? { parameters } : {}) };
    }
    const originalSettings = isNew ? "" : JSON.stringify(payload(false));
    const result = el("p", "", { role: "status" });
    const catalogResult = el("p", "", { role: "status" });
    let draftRevision = 0;
    function invalidateTest() {
      draftRevision++;
      result.textContent = "";
      catalogResult.textContent = "";
    }
    u.listen(form.form, "input", invalidateTest, dialog.signal);
    u.listen(form.form, "change", invalidateTest, dialog.signal);
    function runProbe() { return dialog.run(async () => {
      const saved = !isNew;
      if (form.submit.disabled || dialog.signal.aborted) return;
      if (!saved && !checkCompat()) return;
      const f = saved ? null : payload(true);
      const spec = saved ? undefined : draftSpec();
      if (!saved && (!f.name || !endpoint.value.trim() || !vendor.value || endpoint.validity?.typeMismatch)) {
        result.textContent = t("Enter the provider, model ID and service URL before testing.", "测试前请填写厂商、模型 ID 和服务地址。");
        return;
      }
      check.disabled = form.submit.disabled = true;
      result.textContent = saved ? t("Testing the saved connection…", "正在测试已保存的连接…") :
        t("Testing the draft connection…", "正在测试草稿连接…");
      const version = draftRevision, testedBinding = bindingKey();
      const stillCurrent = () => !dialog.signal.aborted && draftRevision === version && bindingKey() === testedBinding;
      try {
        const probe = saved ? api(keyPath(model.id) + "/test", { method: "POST", signal: dialog.signal }) :
          api("/models/tests/" + testKinds[type.value], { method: "POST", signal: dialog.signal, data: {
            modelName: f.name, baseUrl: endpoint.value.trim(), provider: vendor.value,
            ...(f.parameters?.api_key ? { apiKey: f.parameters.api_key } : {}),
            ...(spec ? { spec } : {}),
            ...(type.value === "Embedding" && num(dim) ? { dimension: num(dim) } : {}),
            ...(type.value === "Embedding" && adjustable.checked ? { supportsDimensionOverride: true } : {}),
          } });
        // The draft key remains in this password input so that testing and
        // saving the same connection do not require re-entry. Leaving the
        // drawer or switching the credential binding still clears it.
        const res = await probe;
        if (!stillCurrent()) return;
        const available = res?.available;
        const dimension = res?.dimension;
        const expected = saved ? p.embedding_parameters?.dimension : num(dim);
        if (available === true && type.value === "Embedding" && Number.isInteger(dimension) && dimension > 0 &&
            Number.isInteger(expected) && expected > 0 && dimension !== expected) {
          result.textContent = t("The provider responded, but returned dimension ", "厂商已响应，但返回的向量维度为 ") + dimension +
            t("; expected ", "，预期为 ") + expected + t(".", "。");
          return;
        }
        const failure = saved
          ? t("WeKnora could not verify the saved connection. Check the saved credentials, model protocol and provider status.",
            "WeKnora 未能验证已保存的连接，请检查已存凭据、模型协议和厂商状态。")
          : f.parameters?.api_key
            ? t("WeKnora could not verify this draft. Check the supplied credentials and provider protocol.",
              "WeKnora 未能验证此草稿，请检查本次填写的凭据和厂商协议。")
            : t("WeKnora could not verify this draft. No credentials were sent with the draft.",
              "WeKnora 未能验证此草稿；本次草稿测试未发送凭据。");
        const success = type.value === "KnowledgeQA"
          ? t("WeKnora reports the endpoint is reachable, but protocol compatibility is not confirmed.",
            "WeKnora 报告端点可达，但尚未确认模型协议兼容。")
          : t("Connection verified.", "连接验证通过。");
        result.textContent = (available === true ? success :
          available === false ? failure : t("No confirmed connection result.", "未返回可确认的连接结果。"))
          + (available === true && Number.isInteger(dimension) ? " " + t("Dimension: ", "实际维度：") + dimension : "");
      } catch (cause) {
        if (stillCurrent()) {
          result.textContent = "";
          throw cause;
        }
      } finally {
        if (!dialog.signal.aborted) check.disabled = form.submit.disabled = false;
      }
    }); }
    const check = button(t("Test connection", "测试连接"), () => void runProbe());
    const cancel = button(t("Cancel", "取消"), () => dialog.requestClose?.(), { class: "kb-model-cancel" });
    const catalog = button(t("Load provider options", "加载厂商选项"), () => void dialog.run(async () => {
      if (!checkCompat()) return;
      const spec = draftSpec();
      catalog.disabled = true;
      const version = draftRevision;
      try {
        const value = await api("/models/catalog/resolve", { method: "POST", signal: dialog.signal, data: {
          provider: vendor.value, model: name.value.trim(), model_type: type.value,
          ...(spec ? { spec } : {}),
          ...(endpoint.value.trim() ? { base_url: endpoint.value.trim() } : {}),
        } });
        if (dialog.signal.aborted || version !== draftRevision) return;
        const data = value?.data ?? value;
        const known = data?.model ?? data;
        const capability = [known?.api, Array.isArray(known?.thinking_levels) ? known.thinking_levels.join(", ") : "", Number.isInteger(known?.dimension) ? String(known.dimension) : ""].filter(x => typeof x === "string" && x);
        catalogResult.textContent = capability.length
          ? t("Provider catalog: ", "厂商目录：") + capability.join(" · ")
          : t("No extra options were reported by the provider.", "厂商未返回其他选项。");
      } finally { catalog.disabled = false; }
    }));
    const catalogTools = el("div", "", { class: "kb-model-catalog-tools" });
    catalogTools.append(catalog, catalogResult);
    if (isNew || p.provider) access.append(catalogTools);
    const feedback = el("div", "", { class: "kb-model-test-feedback" });
    feedback.append(el("small", isNew
      ? t("Testing calls the provider and may incur charges. It does not save a model.", "测试会调用厂商并可能产生费用，不会保存模型。")
      : t("Test connection uses the saved settings and stored credentials, not unsaved form changes. The provider may charge for the test.",
        "测试连接使用已保存的设置与凭据，不包含未保存的改动；厂商可能收取测试费用。"), { class: "kb-muted" }), result);
    dialog.signal.addEventListener("abort", clearSecrets, { once: true });
    form.finish({ actions: [check, cancel], feedback });
    dialog.heading?.setAttribute("tabindex", "-1");
    dialog.heading?.focus?.({ preventScroll: true });
  }
  function credentials(item, trigger) {
    const dialog = u.dialog(t("Model credentials", "模型凭据"), trigger, "kb-modal");
    const form = dialog.form(t("Replace entered credentials", "替换已输入的凭据"), async () => {
      const data = {};
      for (const [key, node] of Object.entries(controls)) if (node.value.trim()) data[key] = node.value.trim();
      if (!Object.keys(data).length) { form.submit.disabled = false; return; }
      form.form.inert = true;
      try {
        await api(keyPath(item.id) + "/credentials", { method: "PUT", data, signal: dialog.signal });
        await dialog.close(); reload();
      } finally {
        form.form.inert = false;
        for (const node of Object.values(controls)) node.value = "";
      }
    });
    const controls = {};
    for (const key of credentialFields) {
      const label = key === "api_key" ? t("API key", "API Key") : t("Provider secret", "厂商密钥");
      const configured = !!item.credentials?.[key]?.configured;
      controls[key] = field(form.form, key, label + (configured ? t(" (configured)", "（已配置）") : ""), { type: "password", autocomplete: "new-password" });
      if (configured) {
        form.form.append(button(t("Clear ", "清除 ") + label, () => {
          if (form.form.inert || dialog.signal.aborted) return;
          const clear = u.dialog(t("Clear model credential", "清除模型凭据"), trigger, "kb-modal");
          clear.panel.append(el("p", t("Remove the stored credential for this model?", "移除此模型中存储的凭据？")));
          clear.form(t("Confirm", "确认"), async () => {
            await api(keyPath(item.id) + "/credentials/" + key, { method: "DELETE", signal: clear.signal });
            await clear.close(); reload();
          }).finish();
        }));
      }
    }
    dialog.panel.append(el("p", t("Leave a credential blank to keep its current value.", "凭据留空时保留原值。")));
    form.finish();
  }
  function showUsage(item, trigger, usage) {
    const dialog = u.dialog(t("Model is still in use", "模型仍被引用"), trigger, "kb-modal kb-model-usage");
    dialog.panel.append(el("p",
      t("Remove the references to this model before deleting it: ", "请先解除对此模型的引用，再删除：") + (modelLabel(item) || title(item.type))));
    function group(label, names = [], count = 0) {
      if (!names.length && !count) return;
      dialog.panel.append(el("h3", count ? label + " (" + numbers.format(count) + ")" : label));
      if (names.length) {
        const references = el("ul");
        references.append(...names.map(name => el("li", name)));
        dialog.panel.append(references);
      }
    }
    group(t("Knowledge bases", "知识库"), usage?.libraries, usage?.libraryTotal);
    group(t("Agents", "智能体"), usage?.agents, usage?.agentTotal);
    if (usage?.memory) dialog.panel.append(el("h3", t("Long-term memory", "长期记忆")));
    if (usage?.tenantDefault) dialog.panel.append(el("h3", t("Tenant retrieval settings", "租户检索设置")),
      el("p", t("This model is the tenant’s saved default reranker.", "此模型是租户已保存的默认重排模型。")));
    if (!usage?.libraries?.length && !usage?.libraryTotal && !usage?.agents?.length && !usage?.agentTotal &&
        !usage?.memory && !usage?.tenantDefault) {
      dialog.panel.append(el("p", t("WeKnora did not provide the reference details.", "WeKnora 未返回具体引用信息。"), { class: "kb-muted" }));
    }
  }

  async function deleteModel(item, trigger) {
    if (deleting || loading || signal.aborted || needsReadback.has(item.id) ||
        !collection.some(model => model.id === item.id && model.is_builtin === false)) return;
    // Native DELETE handles knowledge-base, agent and memory references. The
    // tenant rerank default is a separate configuration not checked by v0.8.3.
    deleting = trigger.disabled = true;
    header.inert = toolbar.inert = list.inert = true;
    deleteError.textContent = "";
    deleteStatus.textContent = t("Deleting model…", "正在删除模型…");
    let failure = null, submitted = false;
    try {
      if (item.type === "Rerank") {
        const savedId = savedRerankDefault(await api("/retrieval/settings", { signal }));
        if (savedId === null) throw new Error("Tenant rerank default is unavailable");
        if (savedId === item.id) {
          throw Object.assign(new Error("Tenant default in use"), {
            code: "model_in_use", status: 409, modelUsage: { tenantDefault: true },
          });
        }
      }
      if (signal.aborted) return;
      submitted = true;
      const response = await api(keyPath(item.id), { method: "DELETE", signal });
      if (response !== null && response?.deleted !== true) throw new Error("Deletion was not confirmed");
    } catch (cause) {
      failure = cause;
    } finally {
      deleting = trigger.disabled = false;
      header.inert = toolbar.inert = list.inert = false;
      deleteStatus.textContent = "";
    }
    if (signal.aborted) return;
    if (!failure) {
      collection = collection.filter(model => model.id !== item.id);
      deleteStatus.textContent = t("Model deleted.", "模型已删除。");
      draw();
      list.focus?.();
      reload();
    } else if (failure.code === "model_in_use" && failure.status === 409) {
      showUsage(item, trigger, failure.modelUsage);
    } else if (!submitted) {
      deleteError.textContent = t("Could not verify the tenant’s default reranker. No deletion request was sent.",
        "无法核对租户默认重排模型，未发送删除请求。");
      trigger.focus?.();
    } else {
      const uncertain = !definiteWriteRejection(failure);
      if (uncertain || failure.status === 404) {
        needsReadback.add(item.id);
        trigger.disabled = true;
        reconcile.hidden = false;
      }
      deleteError.textContent = uncertain
        ? t("The deletion outcome is unknown. Refresh the model list to verify before trying again.", "无法确认删除结果。请先刷新模型列表核对，再决定是否重试。")
        : u.errorText(failure);
      if (trigger.disabled) reconcile.focus?.();
      else trigger.focus?.();
    }
  }
  reload();
}
