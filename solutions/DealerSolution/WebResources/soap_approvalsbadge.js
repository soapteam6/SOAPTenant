/*
 * The "needs you" count on the CRM's left menu, on the Approvals item (the
 * user, 2026-11-28: "show the count of how many things that are waiting on you
 * no matter what app you are in ... in the model driven navigation side
 * panel"). The SOAP twin of Moskal's unread-texts bubble
 * (moskal-design-systems/webresources/svm_unreadbadge.js, faac67b).
 *
 * Uploaded as the web resource soap_approvalsbadge.js, it's loaded onto the
 * CRM page by each code app's wrapper (the block "the approvals count on the
 * CRM's left menu", webresources/approvalsbadge-loader.js), once per tab; it
 * keeps running there when you leave the app, until the tab reloads. Loaded
 * that way it's quiet in the console. Pasted into the console (frame picker on
 * "top"), it says what it found ("[approvals badge] ..."). Either way,
 * __soapApprovalsBadge.stop() takes it off.
 *
 * What it counts, in the signed-in person's own browser, as them: the
 * Approvals app's "Needs you" (soap-design-system/requestThread `needsMe`):
 *   1. requests in progress I filed whose turn is the requester's;
 *   2. requests in progress on the assignee's turn (none stored is the
 *      assignee's), with an active step that's mine by name or through a
 *      security role I hold: someone else's, or my own when I hold an
 *      `adminRoles` role (the approvals settings row), since only an admin may
 *      act on a request they filed (2026-12-06, the user: "the chip alert js
 *      should show for all currently assigned to me").
 * Act on all and Read all never count (they'd light every request in the
 * org), nor a request still routing, nor the steps of someone away I decide
 * for (the Assigned view shows those, "Needs you" doesn't).
 *
 * Every 30 seconds while the tab is in view, when it comes back into view, and
 * at once when an app posts { type: "soap-approvals-changed" } to the CRM page.
 *
 * Unsupported by Microsoft: it finds the menu item by its label. If their
 * markup changes, it finds nothing and draws nothing; nothing else is touched.
 *
 * Plain JavaScript with no build: it runs as is in the CRM page. Under Node it
 * only exports its count, which test/approvalsBadge.test.mjs compares with
 * requestThread's `needsMe` over the same rows, so the two can't drift apart.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else if (root && root.document) {
    // A wrapper's <script id="soap-approvals-badge-script">: quiet. Pasted into the console: says what it finds.
    var script = root.document.currentScript;
    api.start(root, { quiet: !!(script && script.id === "soap-approvals-badge-script") });
  }
})(typeof window !== "undefined" ? window : undefined, function () {
  "use strict";

  /** approvals.ts' APPROVAL_STATUS.inProgress and STEP_STATUS.active. */
  var IN_PROGRESS = 1;
  var STEP_ACTIVE = 1;
  /** requestThread.ts' TURN_VALUE. */
  var TURN_REQUESTER = 0;
  var TURN_ASSIGNEE = 1;
  /**
   * The menu item: the CRM sitemap's SubArea subarea_219737b4 (the Approvals app's web resource), found
   * by that id first, which survives a rename and travels with the solution (UCI draws it as
   * li#sitemap-entity-subarea_219737b4). Failing that, by its label; the first one found wins. The
   * item was renamed "Approvals" → "Request" on 2026-12-03, and matching only the old label drew no chip.
   */
  var SUBAREA_ID = "subarea_219737b4";
  var LABELS = ["Request", "Requests", "Approvals"];
  var POLL_MS = 30000;
  /** The least time between two counts, however many messages come. */
  var MIN_GAP_MS = 2000;
  /** What an app posts to window.top when what waits on the user may have changed. */
  var APPROVALS_CHANGED = "soap-approvals-changed";
  /** soap_appsettings.soap_key of the approvals row (approvals.ts' APPROVALS_KEY), which holds `adminRoles`. */
  var APPROVALS_KEY = "approvals";
  /** Request ids per read of the requests behind my steps (keeps the URL short). */
  var CHUNK = 40;
  var LOG = "[approvals badge]";
  var GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

  /** roleIds.ts' normalizeId: no braces, lower case. */
  function bare(id) {
    return String(id == null ? "" : id).trim().replace(/^\{|\}$/g, "").toLowerCase();
  }
  function guidOrNull(id) {
    var b = bare(id);
    return GUID.test(b) ? b : null;
  }

  /**
   * Whether I hold an `adminRoles` role (approvalEngine's isAdmin), read from
   * the approvals settings row's JSON. No row, a row that doesn't parse, or a
   * failed read: not an admin, which shows less, never more.
   */
  async function isAdminOf(query, roles) {
    if (!roles.length) return false;
    try {
      var rows = await query("settings", { select: ["soap_configuration"], filter: "soap_key eq '" + APPROVALS_KEY + "' and statecode eq 0" });
      var raw = rows && rows[0] && rows[0].soap_configuration;
      var cfg = typeof raw === "string" ? JSON.parse(raw) : raw;
      var admins = cfg && Array.isArray(cfg.adminRoles) ? cfg.adminRoles.map(guidOrNull).filter(Boolean) : [];
      return roles.some(function (r) { return admins.indexOf(r) >= 0; });
    } catch (e) {
      return false;
    }
  }

  /**
   * How many requests wait on me. `query(table, options)` returns every row:
   * table "requests" (soap_approval), "steps" (soap_approvalstep) or
   * "settings" (soap_appsettings), options { select, filter }. `roleIds` are
   * the security roles I hold. Returns { count, ids }: the requests, filed and
   * assigned, each once.
   */
  async function countWaiting(query, userId, roleIds) {
    var me = guidOrNull(userId);
    if (!me) return { count: 0, ids: [] };
    var roles = [];
    (roleIds || []).forEach(function (r) {
      var g = guidOrNull(r);
      if (g && roles.indexOf(g) < 0) roles.push(g);
    });

    // 1. Mine, back on my side.
    var filed = await query("requests", {
      select: ["soap_approvalid"],
      filter: "_createdby_value eq " + me + " and soap_status eq " + IN_PROGRESS + " and soap_turn eq " + TURN_REQUESTER,
    });

    // 2. With an active step of mine, on the assignee's turn: someone else's, or (an admin) my own too.
    var admin = await isAdminOf(query, roles);
    var who = ["_soap_assignee_value eq " + me].concat(roles.map(function (r) { return "soap_assigneeroleid eq '" + r + "'"; }));
    var steps = await query("steps", {
      select: ["_soap_approval_value"],
      filter: "soap_status eq " + STEP_ACTIVE + " and (" + who.join(" or ") + ")",
    });
    var stepIds = [];
    steps.forEach(function (s) {
      var g = guidOrNull(s._soap_approval_value);
      if (g && stepIds.indexOf(g) < 0) stepIds.push(g);
    });
    var assigned = [];
    for (var i = 0; i < stepIds.length; i += CHUNK) {
      var some = stepIds.slice(i, i + CHUNK).map(function (id) { return "soap_approvalid eq " + id; });
      var rows = await query("requests", {
        select: ["soap_approvalid"],
        filter:
          "soap_status eq " + IN_PROGRESS +
          " and (soap_turn eq " + TURN_ASSIGNEE + " or soap_turn eq null)" +
          (admin ? "" : " and _createdby_value ne " + me) +
          " and (" + some.join(" or ") + ")",
      });
      assigned = assigned.concat(rows);
    }

    var ids = [];
    filed.concat(assigned).forEach(function (r) {
      var g = guidOrNull(r.soap_approvalid);
      if (g && ids.indexOf(g) < 0) ids.push(g);
    });
    return { count: ids.length, ids: ids };
  }

  /** The security roles I hold, from the page's own context (no read). */
  function rolesOf(settings) {
    var out = [];
    try {
      var roles = settings && settings.roles;
      var list = roles && typeof roles.get === "function" ? roles.get() : Array.isArray(roles) ? roles : null;
      if (list) list.forEach(function (r) { out.push(r && typeof r === "object" ? r.id : r); });
      else if (settings && Array.isArray(settings.securityRoles)) out = settings.securityRoles.slice();
    } catch (e) {
      /* no roles: role-assigned steps don't count, which shows less, never more */
    }
    return out;
  }

  // ---- in the CRM ---------------------------------------------------------------

  var TABLES = { requests: "soap_approval", steps: "soap_approvalstep", settings: "soap_appsettings" };

  /** Xrm.WebApi as countWaiting's query, following the pages. */
  function xrmQuery(xrm) {
    return async function (table, o) {
      var parts = ["$select=" + o.select.join(",")];
      if (o.filter) parts.push("$filter=" + encodeURIComponent(o.filter));
      var res = await xrm.WebApi.retrieveMultipleRecords(TABLES[table], "?" + parts.join("&"), 5000);
      var rows = (res && res.entities) || [];
      while (res && res.nextLink) {
        res = await xrm.WebApi.retrieveMultipleRecords(TABLES[table], res.nextLink.slice(res.nextLink.indexOf("?")), 5000);
        rows = rows.concat((res && res.entities) || []);
      }
      return rows;
    };
  }

  function labelOf(el) {
    return (el.getAttribute("aria-label") || el.getAttribute("title") || el.textContent || "").replace(/\s+/g, " ").trim();
  }

  function idOf(el) {
    return String(el.id || el.getAttribute("id") || el.getAttribute("data-id") || "").toLowerCase();
  }

  /** The left menu's items, and the one that's Approvals: by its SubArea id, else by label. */
  function findItem(doc) {
    var items = Array.prototype.slice.call(doc.querySelectorAll('[role="treeitem"], li[id^="sitemap-entity"]'));
    for (var k = 0; k < items.length; k++) {
      var id = idOf(items[k]);
      if (id === SUBAREA_ID || id.slice(-(SUBAREA_ID.length + 1)) === "-" + SUBAREA_ID) return { item: items[k], items: items };
    }
    for (var l = 0; l < LABELS.length; l++) {
      for (var i = 0; i < items.length; i++) {
        if (labelOf(items[i]).toLowerCase() === LABELS[l].toLowerCase()) return { item: items[i], items: items };
      }
    }
    return { item: null, items: items };
  }

  /** The chip's words: "3", "99+", and its tooltip. */
  function chipText(count) {
    return count > 99 ? "99+" : String(count);
  }
  function chipTitle(count) {
    return count + (count === 1 ? " request needs you" : " requests need you");
  }

  function start(win, options) {
    var quiet = !!(options && options.quiet);
    var minGap = options && options.minGapMs != null ? options.minGapMs : MIN_GAP_MS;
    var say = function () { if (!quiet) console.log.apply(console, [LOG].concat([].slice.call(arguments))); };
    var warn = function () { if (!quiet) console.warn.apply(console, [LOG].concat([].slice.call(arguments))); };
    try {
      if (win.__soapApprovalsBadge) {
        say("already running; refreshing");
        win.__soapApprovalsBadge.refresh();
        return;
      }
      var xrm = win.Xrm;
      var doc = win.document;
      if (!xrm || !xrm.WebApi || !xrm.Utility) {
        warn("no Xrm on this page. In the console's frame picker, choose top, then paste again.");
        return;
      }
      var settings = xrm.Utility.getGlobalContext().userSettings;
      var userId = settings && settings.userId;
      if (!guidOrNull(userId)) {
        warn("no signed-in user id; nothing to count.");
        return;
      }
      run(win, doc, xrm, settings, userId, minGap, say, warn);
    } catch (e) {
      warn("couldn't start:", e && e.message ? e.message : e);
    }
  }

  function run(win, doc, xrm, settings, userId, minGap, say, warn) {
    var query = xrmQuery(xrm);
    var count = 0;
    var reported = false;

    var badge = doc.createElement("span");
    badge.id = "soap-approvals-badge";
    badge.setAttribute("role", "status");
    badge.style.cssText = [
      "position:absolute", "z-index:2", "pointer-events:none",
      "min-width:18px", "height:18px", "padding:0 5px", "box-sizing:border-box", "border-radius:9px",
      "background:#c50f1f", "color:#fff", "font:600 11px/18px 'Segoe UI',sans-serif", "text-align:center",
      "box-shadow:0 0 0 2px #fff",
    ].join(";");

    function place() {
      try {
        var found = findItem(doc);
        if (!found.item) {
          if (!reported) {
            reported = true;
            warn("couldn't find the menu item. Labels seen:", found.items.map(labelOf));
          }
          if (badge.parentNode) badge.parentNode.removeChild(badge);
          return;
        }
        if (count === 0) {
          if (badge.parentNode) badge.parentNode.removeChild(badge);
          return;
        }
        var item = found.item;
        if (win.getComputedStyle(item).position === "static") item.style.position = "relative";
        // Collapsed menu: on the icon's corner; open: at the row's right end.
        var narrow = item.getBoundingClientRect().width < 90;
        badge.style.top = narrow ? "2px" : "50%";
        badge.style.right = narrow ? "2px" : "10px";
        badge.style.transform = narrow ? "none" : "translateY(-50%)";
        badge.textContent = chipText(count);
        badge.title = chipTitle(count);
        if (badge.parentNode !== item) item.appendChild(badge);
      } catch (e) {
        /* the menu changed under us: no chip this time */
      }
    }

    // One count at a time, at most one every minGap: a burst of "changed" messages is one count after it.
    var counting = false;
    var again = false;
    var last = 0;
    var said = null;
    async function count1() {
      try {
        var r = await countWaiting(query, userId, rolesOf(settings));
        count = r.count;
        var line = count + " waiting on you";
        if (line !== said) say(line);
        said = line;
      } catch (e) {
        // A failed read keeps the last count rather than flashing it off.
        warn("couldn't count:", e && e.message ? e.message : e);
      }
      place();
    }
    async function refresh() {
      if (counting) {
        again = true;
        return;
      }
      counting = true;
      try {
        var wait = last + minGap - Date.now();
        if (wait > 0) await new Promise(function (done) { win.setTimeout(done, wait); });
        do {
          again = false;
          last = Date.now();
          await count1();
        } while (again);
      } catch (e) {
        /* never thrown into the page */
      } finally {
        counting = false;
      }
    }

    // The menu redraws when it opens, closes or changes area: put the chip back.
    var queued = false;
    var observer = new win.MutationObserver(function () {
      if (queued) return;
      queued = true;
      win.requestAnimationFrame(function () {
        queued = false;
        if (count > 0 && !doc.contains(badge)) place();
      });
    });
    observer.observe(doc.body, { childList: true, subtree: true });

    // An app says what waits on the user may have changed. The message carries nothing but its type,
    // and only starts a count of our own, so it doesn't matter which frame sent it.
    function onMessage(e) {
      if (e && e.data && e.data.type === APPROVALS_CHANGED) refresh();
    }
    function onShow() {
      if (!doc.hidden) refresh();
    }
    win.addEventListener("message", onMessage);
    doc.addEventListener("visibilitychange", onShow);
    var timer = win.setInterval(function () { if (!doc.hidden) refresh(); }, POLL_MS);

    win.__soapApprovalsBadge = {
      refresh: refresh,
      count: function () { return count; },
      stop: function () {
        win.clearInterval(timer);
        observer.disconnect();
        win.removeEventListener("message", onMessage);
        doc.removeEventListener("visibilitychange", onShow);
        if (badge.parentNode) badge.parentNode.removeChild(badge);
        delete win.__soapApprovalsBadge;
        console.log(LOG, "stopped");
      },
    };
    say("running for", bare(userId));
    refresh();
  }

  return {
    countWaiting: countWaiting,
    rolesOf: rolesOf,
    chipText: chipText,
    chipTitle: chipTitle,
    APPROVALS_CHANGED: APPROVALS_CHANGED,
    POLL_MS: POLL_MS,
    start: start,
  };
});
