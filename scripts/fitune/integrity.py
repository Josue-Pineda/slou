"""Compares Fitune's full export (CSV) with what Slou has, client by client."""
import csv, json, sys, re, collections
csvdir, dbdir = sys.argv[1], sys.argv[2]
rows = lambda f: list(csv.DictReader(open(f"{csvdir}/{f}.csv", encoding="utf-8-sig")))
db = lambda f: json.load(open(f"{dbdir}/{f}.json"))[0]["results"]
parsed = lambda f: json.load(open(f"{csvdir}/{f}.rows.json"))["rows"]
contacts, packs_csv, att_csv = rows("contactos"), parsed("paquetes"), parsed("asistencias")
users = {u["email"]: u for u in db("users")}
visits, packs = db("visits"), db("packs")
out = collections.OrderedDict(); bad = collections.defaultdict(list)
def phone(p):
    d = re.sub(r"\D", "", p or "")
    if len(d) == 13 and d.startswith("521"): d = d[3:]
    elif len(d) == 12 and d.startswith("52"): d = d[2:]
    return d if len(d) == 10 and not re.fullmatch(r"(\d)\1{9}", d) else None

# 1. Every Fitune contact exists in Slou.
emails = {c["Email"].strip().lower() for c in contacts if c["Email"].strip()}
missing = sorted(emails - users.keys()); out["contactos Fitune"] = len(emails); out["contactos que faltan en Slou"] = len(missing); bad["contacto faltante"] += missing
# 2. Attended classes per client: Fitune's own counter vs its attendance report vs Slou.
att_fitune_rows = collections.Counter(a["email"].strip().lower() for a in att_csv if a["status"] == "attended")
att_slou = collections.Counter(v["email"] for v in visits if v["status"] == "attended")
diff_report = diff_counter = 0
for c in contacts:
    e = c["Email"].strip().lower(); n = int(c["Attended"] or 0)
    if att_fitune_rows[e] != att_slou[e]: diff_report += 1; bad["asistencias report≠Slou"].append(f"{e}: Fitune {att_fitune_rows[e]} vs Slou {att_slou[e]}")
    if n != att_slou[e]: diff_counter += 1; bad["asistencias contador≠Slou"].append(f"{c['Name'].strip()}: Fitune {n} vs Slou {att_slou[e]}")
out["asistencias en reporte Fitune"] = sum(att_fitune_rows.values()); out["asistencias en Slou (de esas clientas)"] = sum(att_slou[e] for e in emails | set(att_fitune_rows))
out["clientas con asistencias distintas (reporte vs Slou)"] = diff_report; out["clientas con asistencias distintas (contador Fitune vs Slou)"] = diff_counter
# 3. Every purchase in Fitune is in Slou (same client, package and purchase date), with its end date.
slou_packs = collections.Counter((p["email"], p["name"], p["purchasedOn"]) for p in packs)
fit_packs = collections.Counter((p["email"].strip().lower(), p["membership"], p["purchasedOn"]) for p in packs_csv)
miss_p = [f"{k} Fitune {n} vs Slou {slou_packs[k]}" for k, n in fit_packs.items() if slou_packs[k] != n]
dup_same_day = [k for k, n in fit_packs.items() if n > 1]
out["compras en Fitune"] = sum(fit_packs.values()); out["compras en Slou (de esas clientas)"] = sum(slou_packs[k] for k in fit_packs); out["compras con conteo distinto"] = len(miss_p); out["compras repetidas el mismo día (se guardan todas)"] = sum(n - 1 for n in fit_packs.values() if n > 1)
bad["compra con conteo distinto"] += miss_p
exp = {(p["email"], p["name"], p["purchasedOn"]): p["expiresOn"] for p in packs}
wrong_exp = [k for k in fit_packs if any(x.get("expiresOn") and (x["email"].strip().lower(), x["membership"], x["purchasedOn"]) == k and exp.get(k) != x["expiresOn"] for x in packs_csv)]
out["compras con vencimiento distinto"] = len(wrong_exp); bad["vencimiento distinto"] += [str(k) for k in wrong_exp]
# 4. Next booking and phone.
nb_bad = 0
for c in contacts:
    e = c["Email"].strip().lower(); nb = c["Próxima reserva"].strip()
    if nb:
        has = [v for v in visits if v["email"] == e and v["status"] == "booked"]
        if not has: nb_bad += 1; bad["próxima reserva faltante"].append(f"{c['Name'].strip()}: {nb}")
out["próximas reservas en Fitune"] = sum(1 for c in contacts if c["Próxima reserva"].strip()); out["próximas reservas que faltan"] = nb_bad
ph = [(c["Email"].strip().lower(), phone(c["Mobile"])) for c in contacts if phone(c["Mobile"])]
ph_bad = [e for e, p in ph if users.get(e, {}).get("phone") != p]
out["teléfonos válidos en Fitune"] = len(ph); out["teléfonos distintos en Slou"] = len(ph_bad); bad["teléfono distinto"] += ph_bad
h = [c for c in contacts if "ctor" in c["Name"] and "Garc" in c["Name"]]
for c in h:
    e = c["Email"].strip().lower()
    out[f"Héctor ({c['Name'].strip()})"] = f"Fitune {c['Attended']} asistencias, membresías activas '{c['Active Memberships']}' · Slou {att_slou[e]} asistencias, paquetes {[p['name'] for p in packs if p['email'] == e]}"
for k, v in out.items(): print(f"{k}: {v}")
for k, v in bad.items():
    if v: print(f"\n## {k} ({len(v)})"); [print("  ", x) for x in v[:12]]
