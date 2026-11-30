// NovaNutrition: shows menu.json and tracks today's calories in this browser.
// Nothing is sent anywhere; your goal and log live in localStorage on your phone.

(function () {
  "use strict";

  const STORAGE_KEY = "novanutrition-v1";
  const DEFAULT_GOAL = 3500;
  const STEP = 1; // servings change in whole steps

  // ---------- Saved state (goal + today's log) ----------

  function todayKey() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  function loadState() {
    let saved = {};
    try {
      saved = JSON.parse(localStorage.getItem(STORAGE_KEY)) || {};
    } catch (e) {
      saved = {};
    }
    const goal = Number(saved.goal) > 0 ? Number(saved.goal) : DEFAULT_GOAL;
    // A new day starts with an empty log.
    const entries = saved.date === todayKey() && Array.isArray(saved.entries) ? saved.entries : [];
    // Older versions allowed half servings; round those to whole ones.
    for (const e of entries) e.servings = Math.max(1, Math.round(Number(e.servings) || 1));
    return { goal, date: todayKey(), entries };
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) {
      // Private browsing can block storage; the page still works for this visit.
    }
  }

  let state = loadState();
  let menu = null;
  let selectedHall = null;
  let selectedMeal = null;
  let wasHome = false;
  let cameFromHome = false;

  // ---------- Helpers ----------

  const $ = (id) => document.getElementById(id);
  const fmt = (n) => Math.round(n).toLocaleString();
  const fmtServings = (n) => String(n);

  function entryCalories(entry) {
    return (entry.calories || 0) * entry.servings;
  }

  function totalCalories() {
    return state.entries.reduce((sum, e) => sum + entryCalories(e), 0);
  }

  function findEntry(id) {
    return state.entries.find((e) => e.id === id);
  }

  // How many servings of a menu row are on the plate (omelets count toward the row they came from).
  function servingsOf(id) {
    return state.entries
      .filter((e) => e.id === id || e.sourceId === id)
      .reduce((sum, e) => sum + e.servings, 0);
  }

  const calText = (n, estimated) => `${estimated ? "≈" : ""}${fmt(n)} cal`;

  let toastTimer = null;
  function toast(text) {
    const el = $("toast");
    el.textContent = text;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), 1600);
  }

  // ---------- Tracking actions ----------

  function addItem(item, hall, meal) {
    const existing = findEntry(item.id);
    if (existing) {
      existing.servings += 1;
    } else {
      // Keep a copy of the item so the log still makes sense after menu.json changes.
      state.entries.push({
        id: item.id,
        name: item.name,
        calories: item.calories,
        serving: item.serving,
        hall: hall,
        meal: meal,
        servings: 1,
      });
    }
    commit();
    const cal = item.calories == null ? "no calorie info" : `+${fmt(item.calories)} cal`;
    toast(`Added ${item.name} (${cal})`);
  }

  function changeServings(id, delta) {
    const entry = findEntry(id);
    if (!entry) return;
    entry.servings += delta;
    if (entry.servings <= 0) {
      removeItem(id);
      return;
    }
    commit();
  }

  function removeItem(id) {
    state.entries = state.entries.filter((e) => e.id !== id);
    commit();
  }

  function commit() {
    saveState();
    renderSummary();
    renderPlate();
    renderMenu();
  }

  // ---------- Rendering: plate bar (total vs goal) ----------

  function renderSummary() {
    const total = totalCalories();
    const goal = state.goal;
    const over = total > goal;
    $("total").textContent = fmt(total);
    $("goal-value").textContent = fmt(goal);
    $("goal-of").textContent = fmt(goal);
    $("plate-bar").classList.toggle("over", over);
    $("bar-fill").style.width = `${Math.min(100, (total / goal) * 100)}%`;
    $("bar").setAttribute("aria-valuemax", String(goal));
    $("bar").setAttribute("aria-valuenow", String(Math.round(total)));
  }

  // ---------- Rendering: the list inside the plate bar ----------

  function renderPlate() {
    const list = $("plate-list");
    list.textContent = "";
    const n = state.entries.reduce((sum, e) => sum + e.servings, 0);
    $("plate-count").textContent = n ? `· ${n} item${n === 1 ? "" : "s"}` : "";
    $("plate-empty").hidden = state.entries.length > 0;
    $("clear-btn").hidden = state.entries.length === 0;

    for (const entry of state.entries) {
      const li = document.createElement("li");

      const name = document.createElement("span");
      name.className = "plate-name";
      name.textContent = entry.name;

      const cal = document.createElement("span");
      cal.className = "plate-cal";
      cal.textContent = entry.calories == null ? "— cal" : calText(entryCalories(entry), entry.estimated);

      const meta = document.createElement("span");
      meta.className = "plate-meta";
      const per = entry.calories == null ? "no calorie info" : `${calText(entry.calories, entry.estimated)} each`;
      meta.textContent = [entry.detail, entry.hall, entry.meal, per].filter(Boolean).join(" · ");

      const stepper = document.createElement("span");
      stepper.className = "stepper";
      stepper.innerHTML =
        '<button type="button" class="minus">−</button>' +
        '<span class="qty"></span>' +
        '<button type="button" class="plus">+</button>';
      stepper.querySelector(".qty").textContent = fmtServings(entry.servings);
      const minus = stepper.querySelector(".minus");
      const plus = stepper.querySelector(".plus");
      minus.setAttribute("aria-label", entry.servings === 1 ? `Remove ${entry.name}` : `One less ${entry.name}`);
      plus.setAttribute("aria-label", `One more ${entry.name}`);
      minus.addEventListener("click", () => changeServings(entry.id, -STEP));
      plus.addEventListener("click", () => changeServings(entry.id, STEP));

      li.append(name, cal, meta, stepper);
      list.append(li);
    }
  }

  function setPlateOpen(open) {
    $("plate").classList.toggle("open", open);
    document.body.classList.toggle("plate-open", open);
    $("plate-bar").setAttribute("aria-expanded", String(open));
  }

  // ---------- Rendering: hall/meal tabs and the menu ----------

  function chip(label, pressed, onClick) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "chip";
    b.textContent = label;
    b.setAttribute("aria-pressed", String(pressed));
    b.addEventListener("click", onClick);
    return b;
  }

  // Pick the meal that fits the time of day, if the hall serves it.
  function defaultMeal(hall) {
    const hour = new Date().getHours();
    const wanted = hour < 11 ? "breakfast" : hour < 16 ? "lunch" : "dinner";
    const match = hall.meals.find((m) => m.meal.toLowerCase().includes(wanted));
    return (match || hall.meals[0]).meal;
  }

  function currentHall() {
    return menu && menu.halls.find((h) => h.slug === selectedHall);
  }

  function renderTabs() {
    const mealTabs = $("meal-tabs");
    mealTabs.textContent = "";
    const hall = currentHall();
    if (!hall) return;
    for (const m of hall.meals) {
      mealTabs.append(
        chip(m.meal, m.meal === selectedMeal, () => {
          selectedMeal = m.meal;
          renderTabs();
          renderMenu();
        })
      );
    }
  }

  // ---------- Home page: hall cards ----------

  // Current time on campus as "HH:MM", so open/closed is right from any time zone.
  function campusTime() {
    return new Intl.DateTimeFormat("en-GB", {
      timeZone: "America/New_York",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(new Date());
  }

  function prettyTime(hhmm) {
    let [h, m] = hhmm.split(":").map(Number);
    if (h === 24) h = 0;
    const suffix = h < 12 ? "AM" : "PM";
    const h12 = h % 12 || 12;
    return m ? `${h12}:${String(m).padStart(2, "0")} ${suffix}` : `${h12} ${suffix}`;
  }

  function hallStatus(hall) {
    if (!hall.meals.length) return { text: "No menu today", cls: "closed" };
    if (!hall.hours || menu.date !== todayKey()) return { text: hall.meals.map((m) => m.meal).join(" · "), cls: "" };
    const now = campusTime();
    const { open, close } = hall.hours;
    if (now >= open && now < close) return { text: `Open now · until ${prettyTime(close)}`, cls: "open" };
    if (now < open) return { text: `Closed · opens ${prettyTime(open)}`, cls: "closed" };
    return { text: "Closed for today", cls: "closed" };
  }

  function renderHome() {
    const list = $("hall-cards");
    list.textContent = "";
    if (!menu.halls.length) {
      list.innerHTML = '<li class="empty">No menus are posted for today.</li>';
      return;
    }
    const template = $("card-template");
    // Halls with a menu today first, keeping Nutrislice's order otherwise.
    const halls = [...menu.halls].sort((a, b) => (b.meals.length > 0) - (a.meals.length > 0));
    for (const hall of halls) {
      const li = template.content.firstElementChild.cloneNode(true);
      const card = li.querySelector(".hall-card");
      card.href = `#${hall.slug}`;
      if (!hall.meals.length) card.classList.add("no-menu");
      const photo = li.querySelector(".hall-photo");
      if (hall.photo) photo.style.backgroundImage = `url("${hall.photo}")`;
      li.querySelector(".hall-name").textContent = hall.hall;
      li.querySelector(".hall-address").textContent = hall.address || "";
      const status = hallStatus(hall);
      const pill = li.querySelector(".hall-status");
      pill.textContent = status.text;
      if (status.cls) pill.classList.add(status.cls);
      list.append(li);
    }
  }

  function greeting() {
    const h = new Date().getHours();
    return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
  }

  // ---------- Switching between home and a hall ----------

  function route() {
    if (!menu) return;
    const slug = decodeURIComponent(location.hash.slice(1));
    const hall = menu.halls.find((h) => h.slug === slug && h.meals.length);
    const onHome = !hall;

    $("home-view").hidden = !onHome;
    $("hall-view").hidden = onHome;
    $("back-btn").hidden = onHome;
    $("title").textContent = onHome ? "NovaNutrition" : hall.hall;

    cameFromHome = !onHome && wasHome;
    wasHome = onHome;

    if (onHome) {
      selectedHall = null;
      $("greeting").textContent = greeting();
      renderHome();
    } else if (selectedHall !== hall.slug) {
      selectedHall = hall.slug;
      selectedMeal = defaultMeal(hall);
      renderTabs();
      renderMenu();
      window.scrollTo(0, 0);
    }
  }

  function renderMenu() {
    const section = $("menu");
    const hall = currentHall();
    if (!hall) return;
    section.textContent = "";

    const meal = hall.meals.find((m) => m.meal === selectedMeal) || hall.meals[0];
    const template = $("item-template");

    for (const station of meal.stations) {
      const wrap = document.createElement("div");
      wrap.className = "station";
      const h2 = document.createElement("h2");
      h2.textContent = station.station;
      const ul = document.createElement("ul");

      const omeletStation = OMELET.test(station.station);
      if (omeletStation) {
        // Cabrini-style station: the toppings are listed as items, so offer a builder on top.
        const id = `omelet-station|${hall.slug}|${meal.meal}`;
        ul.append(builderRow(id, () => openOmelet(stationOmelet(station, id), hall.hall, meal.meal)));
      }

      for (const item of station.items) {
        const li = template.content.firstElementChild.cloneNode(true);
        const btn = li.querySelector(".item");
        li.querySelector(".item-name").textContent = item.name;
        li.querySelector(".item-serving").textContent = item.serving || "";
        const cal = li.querySelector(".item-cal");
        if (item.calories == null) {
          cal.textContent = "— cal";
          cal.classList.add("unknown");
        } else {
          cal.textContent = `${fmt(item.calories)} cal`;
        }
        const count = servingsOf(item.id);
        if (count) {
          btn.classList.add("added");
          li.querySelector(".item-add").textContent = `×${fmtServings(count)}`;
        }
        btn.setAttribute("aria-label", `Add ${item.name}, ${cal.textContent}`);
        if (!omeletStation && OMELET.test(item.name)) {
          // A single "omelet" item (most halls): pick toppings before adding.
          btn.addEventListener("click", () => openOmelet(itemOmelet(item), hall.hall, meal.meal));
        } else {
          btn.addEventListener("click", () => addItem(item, hall.hall, meal.meal));
        }
        ul.append(li);
      }

      wrap.append(h2, ul);
      section.append(wrap);
    }
  }

  // ---------- Omelet builder ----------

  const OMELET = /omelet|omelette/i;
  const EGG = /\begg/i;

  // My calorie estimates per ounce. Used when Nutrislice has no number, or one that
  // is less than half or more than double this (e.g. cheddar listed at 14 cal/oz).
  // First matching pattern wins.
  const PER_OZ_ESTIMATES = [
    [/turkey bacon|canadian bacon/i, 45],
    [/bacon/i, 140],
    [/pepper jack/i, 106],
    [/cheddar/i, 114],
    [/american/i, 105],
    [/swiss/i, 108],
    [/just egg/i, 45],
    [/egg white/i, 15],
    [/\begg/i, 40],
    [/ham\b/i, 35],
    [/sausage/i, 85],
    [/pepper/i, 9],
    [/broccoli/i, 10],
    [/onion/i, 11],
    [/mushroom/i, 6],
    [/tomato/i, 5],
    [/spinach/i, 7],
  ];

  // Toppings offered at halls that list only one "omelet" item (all my estimates, 1 oz each).
  const STANDARD_TOPPINGS = [
    { name: "Bacon", calories: 140, serving: "1 oz" },
    { name: "Peppers", calories: 9, serving: "1 oz" },
    { name: "Onions", calories: 11, serving: "1 oz" },
    { name: "Mushrooms", calories: 6, serving: "1 oz" },
    { name: "Spinach", calories: 7, serving: "1 oz" },
    { name: "Diced tomatoes", calories: 5, serving: "1 oz" },
    { name: "American cheese", calories: 70, serving: "1 slice" },
  ].map((t) => ({ ...t, estimated: true }));

  function ounces(serving) {
    const m = /^\s*([\d.]+)\s*(oz|ounces?)\b/i.exec(serving || "");
    return m ? Number(m[1]) : null;
  }

  // Nutrislice's calories for an ingredient, or my estimate if theirs looks wrong.
  function checked(item) {
    const oz = ounces(item.serving);
    const rule = PER_OZ_ESTIMATES.find(([re]) => re.test(item.name));
    const base = { name: item.name, serving: item.serving, calories: item.calories, estimated: false };
    if (!rule || !oz) return base;
    const estimate = Math.round(rule[1] * oz);
    const c = item.calories;
    const looksWrong = c == null || c < estimate / 2 || c > estimate * 2;
    return looksWrong ? { ...base, calories: estimate, estimated: true } : base;
  }

  function stationOmelet(station, sourceId) {
    const parts = station.items.map(checked);
    return {
      sourceId,
      bases: parts.filter((p) => EGG.test(p.name)),
      toppings: parts.filter((p) => !EGG.test(p.name)),
    };
  }

  function itemOmelet(item) {
    return {
      sourceId: item.id,
      bases: [{ name: item.name, serving: item.serving, calories: item.calories, estimated: false }],
      toppings: STANDARD_TOPPINGS,
    };
  }

  function builderRow(id, onClick) {
    const li = $("item-template").content.firstElementChild.cloneNode(true);
    const btn = li.querySelector(".item");
    btn.classList.add("builder");
    li.querySelector(".item-name").textContent = "Build an omelet";
    li.querySelector(".item-serving").textContent = "Pick your eggs and toppings";
    li.querySelector(".item-cal").textContent = "";
    const count = servingsOf(id);
    if (count) {
      btn.classList.add("added");
      li.querySelector(".item-add").textContent = `×${count}`;
    }
    btn.addEventListener("click", onClick);
    return li;
  }

  let omelet = null; // what the open builder is working on
  const partOf = new WeakMap(); // checkbox/radio -> the ingredient it stands for

  function optionRow(type, name, part, checkedByDefault) {
    const label = document.createElement("label");
    label.className = "option";
    const input = document.createElement("input");
    input.type = type;
    input.name = name;
    input.checked = checkedByDefault;
    partOf.set(input, part);
    const text = document.createElement("span");
    text.className = "option-name";
    text.textContent = part.name;
    const serving = document.createElement("span");
    serving.className = "option-serving";
    serving.textContent = part.serving || "";
    const cal = document.createElement("span");
    cal.className = "option-cal";
    cal.textContent = part.calories == null ? "— cal" : calText(part.calories, part.estimated);
    label.append(input, text, serving, cal);
    return label;
  }

  function fillFieldset(id, rows) {
    const fs = $(id);
    fs.querySelectorAll(".option").forEach((el) => el.remove());
    fs.append(...rows);
    fs.hidden = rows.length === 0;
  }

  function selectedParts() {
    return [...$("omelet-sheet").querySelectorAll("input:checked")].map((i) => partOf.get(i));
  }

  function updateOmeletTotal() {
    const parts = selectedParts();
    const total = parts.reduce((sum, p) => sum + (p.calories || 0), 0);
    const estimated = parts.some((p) => p.estimated);
    $("omelet-add").textContent = `Add to plate · ${calText(total, estimated)}`;
  }

  function openOmelet(options, hall, meal) {
    omelet = { ...options, hall, meal };
    fillFieldset("omelet-bases", options.bases.map((b, i) => optionRow("radio", "base", b, i === 0)));
    fillFieldset("omelet-toppings", options.toppings.map((t) => optionRow("checkbox", "topping", t, false)));
    $("omelet-bases").querySelector("legend").textContent = options.bases.length > 1 ? "Eggs (pick one)" : "Base";
    updateOmeletTotal();
    $("omelet-sheet").querySelector(".sheet-body").scrollTop = 0;
    $("omelet-sheet").hidden = false;
    $("omelet-backdrop").hidden = false;
    document.body.classList.add("sheet-open");
  }

  function closeOmelet() {
    $("omelet-sheet").hidden = true;
    $("omelet-backdrop").hidden = true;
    document.body.classList.remove("sheet-open");
    omelet = null;
  }

  function addOmelet() {
    const base = $("omelet-bases").querySelector("input:checked");
    const toppings = [...$("omelet-toppings").querySelectorAll("input:checked")].map((i) => partOf.get(i));
    const parts = selectedParts();
    const calories = parts.reduce((sum, p) => sum + (p.calories || 0), 0);
    const baseName = base && omelet.bases.length > 1 ? partOf.get(base).name : null;
    const detail = [baseName, toppings.length ? toppings.map((t) => t.name).join(", ") : "no toppings"]
      .filter(Boolean)
      .join(" + ");
    // Same omelet again just adds a serving.
    const id = `omelet|${omelet.sourceId}|${detail}`;
    const existing = findEntry(id);
    if (existing) {
      existing.servings += 1;
    } else {
      state.entries.push({
        id,
        sourceId: omelet.sourceId,
        name: "Omelet",
        detail,
        calories,
        estimated: parts.some((p) => p.estimated),
        hall: omelet.hall,
        meal: omelet.meal,
        servings: 1,
      });
    }
    closeOmelet();
    commit();
    toast(`Added omelet (${calText(calories, parts.some((p) => p.estimated))})`);
  }

  $("omelet-sheet").addEventListener("change", updateOmeletTotal);
  $("omelet-sheet").addEventListener("submit", (event) => {
    event.preventDefault();
    if (omelet) addOmelet();
  });
  $("omelet-cancel").addEventListener("click", closeOmelet);
  $("omelet-backdrop").addEventListener("click", closeOmelet);

  // ---------- Goal editing ----------

  function setupGoal() {
    const btn = $("goal-btn");
    const form = $("goal-form");
    const input = $("goal-input");

    btn.addEventListener("click", () => {
      btn.hidden = true;
      form.hidden = false;
      input.value = state.goal;
      input.focus();
      input.select();
    });

    function close() {
      form.hidden = true;
      btn.hidden = false;
    }

    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const value = Math.round(Number(input.value));
      if (value >= 500 && value <= 10000) {
        state.goal = value;
        saveState();
        renderSummary();
        toast(`Goal set to ${fmt(value)} cal`);
      }
      close();
    });

    input.addEventListener("keydown", (event) => {
      if (event.key === "Escape") close();
    });
  }

  // ---------- Start up ----------

  function showNotice(text) {
    const el = $("notice");
    el.textContent = text;
    el.hidden = !text;
  }

  async function loadMenu() {
    try {
      // no-cache: always ask the server for this morning's file.
      const response = await fetch("menu.json", { cache: "no-cache" });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      menu = await response.json();
    } catch (err) {
      $("hall-cards").innerHTML = '<li class="empty">Couldn\'t load the menu. Check your connection and refresh.</li>';
      return;
    }

    if (menu.date !== todayKey()) {
      showNotice(`These menus are for ${menu.date}. Today's menus haven't been downloaded yet.`);
    }

    const updated = menu.generated_at ? new Date(menu.generated_at).toLocaleString() : "unknown";
    $("foot").innerHTML =
      'Menus from <a href="https://villanovauniversity.nutrislice.com/" rel="noopener">Villanova Nutrislice</a>. ' +
      "Updated " + updated + ".";

    route();
  }

  window.addEventListener("hashchange", route);
  $("back-btn").addEventListener("click", () => {
    // If we got here from the home page, go back in history so the phone's back
    // gesture and this button agree; otherwise (opened a hall link directly) go home.
    if (cameFromHome) history.back();
    else location.hash = "";
  });

  // If the page stays open past midnight, start a fresh day when it comes back.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && state.date !== todayKey()) {
      state = loadState();
      commit();
    }
  });

  $("clear-btn").addEventListener("click", () => {
    state.entries = [];
    commit();
  });

  $("plate-bar").addEventListener("click", () => setPlateOpen(!$("plate").classList.contains("open")));
  $("plate-backdrop").addEventListener("click", () => setPlateOpen(false));
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      setPlateOpen(false);
      closeOmelet();
    }
  });

  setupGoal();
  renderSummary();
  renderPlate();
  loadMenu();
})();
