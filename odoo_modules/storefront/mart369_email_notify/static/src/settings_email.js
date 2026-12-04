/** Settings > Email - the twin of Settings > WhatsApp, in the back office.
 *
 * The server already ships an `email` group (models/config.py); this only
 * shows a tab for it. The cards come from mart369_payment's MessageSteps,
 * with a subject line added.
 */

import { patch } from "@web/core/utils/patch";
import { _t } from "@web/core/l10n/translation";
import { SettingsDesk } from "@mart369_payment/desk/settings_desk";

patch(SettingsDesk.prototype, {
    get tabItems() {
        const tabs = super.tabItems;
        if (this.state.saved?.email) {
            // In its place in the base screen's tab order (after WhatsApp).
            this.insertTab(tabs, ["email", _t("E-mail"), null]);
        }
        return tabs;
    },
});
