/** @odoo-module **/

import { patch } from "@web/core/utils/patch";
import { _t } from "@web/core/l10n/translation";
import { ConnectNumber } from "@whatsapp_gateway/connect/connect";

patch(ConnectNumber.prototype, {
    onLoaded(data) {
        super.onLoaded(data);
        Object.assign(this.state.values, { employee_id: 0, employee_name: "" });
        Object.assign(this.state, { empSearch: "", empOpen: false, empActive: 0 });
        if (this.state.picked) {
            this.prefillEmployee(this.state.picked.label);
        }
    },
    pick(row) {
        super.pick(row);
        this.prefillEmployee(row && row.label);
    },
    /** A number named in the panel ("Guru") brings its employee along: the one
     *  of that name, or a new one with that name. Never over a choice made. */
    prefillEmployee(label) {
        const v = this.state.values;
        const name = (label || "").trim();
        if (!name || Number(v.employee_id) > 0 || String(v.employee_id) === "new") {
            return;
        }
        const norm = (s) => (s || "").trim().replace(/\s+/g, " ").toLowerCase();
        const same = (this.state.data.employees || []).filter((e) => norm(e.name) === norm(name));
        if (same.length === 1 && !same[0].taken) {
            this.pickEmployee(same[0]);
        } else if (!same.length) {
            v.employee_id = "new";
            v.employee_name = name;
        } else {
            this.state.empSearch = name;      // several of that name: the list shows them
        }
    },
    // ---- the employee, searched (27 Nov 2026)
    get shownEmployees() {
        const word = (this.state.empSearch || "").trim().toLowerCase();
        return (this.state.data.employees || []).filter((e) => !word || (e.name || "").toLowerCase().includes(word)).slice(0, 50);
    },
    get employeeText() {
        if (this.state.empOpen) {
            return this.state.empSearch;
        }
        const v = this.state.values;
        if (String(v.employee_id) === "new") {
            return (v.employee_name || "").trim() ? _t("+ New employee: %s", v.employee_name.trim()) : _t("+ New employee");
        }
        const one = (this.state.data.employees || []).find((e) => e.id === Number(v.employee_id));
        return one ? one.name : "";
    },
    onEmployeeFocus(ev) {
        this.state.empSearch = "";
        this.state.empActive = 0;
        this.state.empOpen = true;
        ev.target.value = "";               // a new search, never after the chosen name
    },
    onEmployeeInput(ev) {
        this.state.empSearch = ev.target.value;
        this.state.empActive = 0;
        this.state.empMoved = false;
        this.state.empOpen = true;
    },
    onEmployeeKey(ev) {
        const list = this.shownEmployees;
        if (ev.key === "ArrowDown") {
            ev.preventDefault();
            this.state.empMoved = true;
            this.state.empActive = Math.min(this.state.empActive + 1, list.length);
        } else if (ev.key === "ArrowUp") {
            ev.preventDefault();
            this.state.empMoved = true;
            this.state.empActive = Math.max(this.state.empActive - 1, 0);
        } else if (ev.key === "Enter") {
            // Enter takes what was typed (5 Dec 2026): the employee of exactly that
            // name, the one chosen with the arrows, the only match, or a new employee.
            ev.preventDefault();
            ev.stopPropagation();
            const typed = (this.state.empSearch || "").trim();
            const norm = (t) => (t || "").trim().replace(/\s+/g, " ").toLowerCase();
            const exact = typed && list.find((x) => norm(x.name) === norm(typed) && !x.taken);
            const e = list[this.state.empActive];
            if (exact) {
                this.pickEmployee(exact);
            } else if (this.state.empMoved && e && !e.taken) {
                this.pickEmployee(e);
            } else if (this.state.empMoved && this.state.empActive === list.length) {
                this.newEmployee();
            } else if (list.length === 1 && !list[0].taken) {
                this.pickEmployee(list[0]);
            } else if (typed) {
                this.newEmployee();
            }
            ev.target.blur();
        } else if (ev.key === "Escape") {
            this.state.empOpen = false;
            ev.target.blur();
        }
    },
    onEmployeeBlur() {
        setTimeout(() => (this.state.empOpen = false), 150);
    },
    pickEmployee(e) {
        if (e.taken) {
            return;
        }
        this.state.values.employee_id = e.id;
        this.state.values.employee_name = "";
        this.state.empOpen = false;
    },
    newEmployee() {
        this.state.values.employee_id = "new";
        this.state.values.employee_name = (this.state.empSearch || "").trim();
        this.state.empOpen = false;
    },
    get employeeOptions() {
        return (this.state.data.employees || []).map((e) => ({
            ...e, text: e.taken ? e.name + " - " + _t("has %s", e.taken) : e.name,
        }));
    },
    get ready1() {
        const v = this.state.values;
        const named = Number(v.employee_id) > 0 || (String(v.employee_id) === "new" && (v.employee_name || "").trim());
        const look = this.state.look;
        const picked = this.state.picked;
        return super.ready1 && (!!named || !!(picked && picked.off_session_id && picked.owner)
            || !!(!picked && look && look.where === "off" && look.owner));
    },
    get forWhom() {
        const v = this.state.values;
        if (String(v.employee_id) === "new") {
            return (v.employee_name || "").trim();
        }
        const one = (this.state.data.employees || []).find((e) => e.id === Number(v.employee_id));
        return one ? one.name : super.forWhom;
    },
    extraValues() {
        const v = this.state.values;
        return { ...super.extraValues(), employee_id: Number(v.employee_id) || 0,
                 employee_name: String(v.employee_id) === "new" ? v.employee_name : "" };
    },
});
