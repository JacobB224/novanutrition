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
      cal.textContent = entry.calories == null ? "— cal" : `${fmt(entryCalories(entry))} cal`;

      const meta = document.createElement("span");
      meta.className = "plate-meta";
      const per = entry.calories == null ? "no calorie info" : `${fmt(entry.calories)} cal each`;
      meta.textContent = [entry.hall, entry.meal, per].filter(Boolean).join(" · ");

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
        const entry = findEntry(item.id);
        if (entry) {
          btn.classList.add("added");
          li.querySelector(".item-add").textContent = `×${fmtServings(entry.servings)}`;
        }
        btn.setAttribute("aria-label", `Add ${item.name}, ${cal.textContent}`);
        btn.addEventListener("click", () => addItem(item, hall.hall, meal.meal));
        ul.append(li);
      }

      wrap.append(h2, ul);
      section.append(wrap);
    }
  }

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
    if (event.key === "Escape") setPlateOpen(false);
  });

  setupGoal();
  renderSummary();
  renderPlate();
  loadMenu();
})();
