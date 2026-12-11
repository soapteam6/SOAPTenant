/*
 * soap_record_to_app.js — a record form that opens its code app full page.
 *
 * Dynamics' header search (and every record link) opens a table's main form, and
 * nothing about the search can be changed. So a form of its own ("Account (app)")
 * runs this on load, passing the app's wrapper web resource as its one parameter:
 *
 *   Handler: SoapRecordToApp.onLoad   Parameters: "soap_account_view_html"
 *   (pass execution context: yes)
 *
 * It opens that web resource in the main area, exactly as the app's own deep link
 * does (pagetype=webresource&webresourceName=<wr>&data=<record id>), so the app
 * fills the page with no command bar, title strip or form card.
 *
 * THE BACK BUTTON. Opening the app pushes a page, so Back would land on this form,
 * which would open the app again: a loop. Before leaving, the form's own history
 * entry is marked with the record id (history.replaceState, its URL unchanged). Back
 * then lands on a marked entry, and the form keeps going back, to the search or list
 * the user came from. A new visit to the record is a new entry with no mark.
 *
 * Only an existing record: a new one (form type 1) has nothing for the app to open.
 * Anything unexpected leaves the form as it is; the form still embeds the app.
 * soap-design-system/test/recordToApp.test.mjs runs it against a fake page.
 */
var SoapRecordToApp = (function () {
  var MARK = "soapRecordToApp";
  // 2 update, 3 read only, 4 disabled: a record that exists.
  var EXISTING = { 2: true, 3: true, 4: true };

  function topWindow() {
    try {
      if (window.top && window.top.history) return window.top;
    } catch (e) {
      /* another origin */
    }
    return window;
  }

  function onLoad(executionContext, webresourceName) {
    try {
      if (!executionContext || !webresourceName) return;
      var form = executionContext.getFormContext();
      if (!EXISTING[form.ui.getFormType()]) return;
      var id = String(form.data.entity.getId() || "")
        .replace(/[{}]/g, "")
        .toLowerCase();
      if (!id) return;

      var history = topWindow().history;
      var state = history.state;

      // Back from the app: this entry was left for it already. Keep going back.
      if (state && typeof state === "object" && state[MARK] === id) {
        history.back();
        return;
      }

      // Mark this entry, keeping whatever Dynamics stored in it.
      try {
        var marked = {};
        if (state && typeof state === "object") {
          for (var k in state) {
            if (Object.prototype.hasOwnProperty.call(state, k)) marked[k] = state[k];
          }
        }
        marked[MARK] = id;
        history.replaceState(marked, "");
      } catch (e) {
        /* no mark: Back would show the form, which still embeds the app */
      }

      Xrm.Navigation.navigateTo(
        { pageType: "webresource", webresourceName: webresourceName, data: id },
        { target: 1 }
      );
    } catch (e) {
      /* leave the form as it is */
    }
  }

  return { onLoad: onLoad };
})();
