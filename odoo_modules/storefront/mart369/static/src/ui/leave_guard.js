/** @odoo-module */
/* Leaving a 369 Mart screen with changes not saved (4 Dec 2026): Save,
 * Leave without saving, or Stay here.
 *
 *   useLeaveGuard({ isDirty: () => bool, save: async () => {}, discard: () => {} })
 *
 * Asked on back, the breadcrumb and another menu - through the action hook
 * and the web client's own "anything not saved?" call, so neither path can
 * be missed; one pop-up however often it is asked. Closing or reloading the
 * browser tab gets the browser's own "Leave site?". */
import { Component } from "@odoo/owl";
import { useComponent } from "@odoo/owl";
import { Dialog } from "@web/core/dialog/dialog";
import { useBus, useService } from "@web/core/utils/hooks";
import { useSetupAction } from "@web/search/action_hook";

export class LeaveDialog extends Component {
    static template = "mart369.LeaveDialog";
    static components = { Dialog };
    static props = {
        close: { type: Function },
        onSave: { type: Function },
        onDiscard: { type: Function },
        onStay: { type: Function, optional: true },
        text: { type: String, optional: true },
    };

    pick(fn) {
        // The choice first, then close: closing alone means "Stay".
        fn?.();
        this.props.close();
    }
}

/** Returns ask(): true to go on leaving, false to stay (or a promise of it). */
export function useLeaveGuard({ isDirty, save, discard, text }) {
    const component = useComponent();
    const dialog = useService("dialog");
    let open = null;

    const ask = () => {
        if (!isDirty()) {
            return true;
        }
        if (open) {
            return open;
        }
        const leaving = new Promise((resolve) => {
            let answered = false;
            let chosen = false;
            const answer = (go) => {
                if (!answered) {
                    answered = true;
                    resolve(go);
                }
            };
            dialog.add(LeaveDialog, {
                text,
                onSave: async () => {
                    chosen = true;
                    await save();
                    // A failed save stays, with its error shown.
                    answer(!isDirty());
                },
                onDiscard: () => {
                    chosen = true;
                    discard?.();
                    answer(true);
                },
                onStay: () => answer(false),
            }, { onClose: () => { if (!chosen) { answer(false); } } });
        });
        open = leaving;
        leaving.finally(() => { if (open === leaving) { open = null; } });
        return leaving;
    };

    useBus(component.env.bus, "CLEAR-UNCOMMITTED-CHANGES", (ev) => {
        if (Array.isArray(ev.detail)) {
            ev.detail.push(() => ask());
        }
    });
    useSetupAction({
        beforeLeave: () => ask(),
        beforeUnload: (ev) => {
            if (isDirty()) {
                ev.preventDefault();
                ev.returnValue = "";
            }
        },
    });
    return ask;
}
