"""
Phase 2 dans un vrai navigateur (Chromium, format téléphone Android, micro simulé).
Pré-requis : une version construite en mode local, servie sur APP_URL, puis :
    python3 tests/e2e/phase2.py
Vérifie : photo de l'écran → lecture des chiffres sur l'appareil → confirmation → valeurs reprises,
note vocale enregistrée, affichage dans le détail, aucune requête vers un service extérieur, aucune erreur JavaScript.
"""
import os, re
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright, expect

URL = os.environ.get("APP_URL", "http://localhost:4173/")
OUT = os.environ.get("SHOTS", "/tmp/shots2")
FIX = os.path.join(os.path.dirname(__file__), "fixtures")
os.makedirs(OUT, exist_ok=True)
errors, external = [], []
host = urlparse(URL).hostname

with sync_playwright() as p:
    browser = p.chromium.launch(args=["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"])
    ctx = browser.new_context(**p.devices["Pixel 7"], locale="fr-FR", timezone_id="Europe/Paris", permissions=["microphone"])
    page = ctx.new_page()
    page.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))
    page.on("console", lambda m: m.type == "error" and errors.append(f"console: {m.text}"))
    page.on("request", lambda r: urlparse(r.url).hostname not in (host, None) and not r.url.startswith(("data:", "blob:")) and external.append(r.url))

    page.goto(URL)
    expect(page.get_by_role("heading", name="Avant de commencer")).to_be_visible()
    for fs in page.locator("fieldset.q").all():
        fs.get_by_role("button", name="Non").click()
    page.get_by_role("button", name="Continuer").click()
    page.get_by_role("button", name="J’ai compris").click()
    # Utilisation normale : l'application a déjà été ouverte une fois (service worker actif)
    page.evaluate("navigator.serviceWorker.ready.then(() => true)")
    page.reload()
    expect(page.get_by_role("button", name="+ Nouvelle séance")).to_be_visible()
    page.wait_for_function("navigator.serviceWorker && navigator.serviceWorker.controller !== null", timeout=15_000)

    # ---------- Tapis : photo de l'écran
    page.get_by_role("button", name="+ Nouvelle séance").click()
    page.get_by_role("button", name=re.compile("Tapis")).click()
    page.screenshot(path=f"{OUT}/01-formulaire.png", full_page=True)
    page.locator('input[type=file]:not([capture])').set_input_files(os.path.join(FIX, "tapis.jpg"))
    expect(page.get_by_text("Valeurs lues sur la photo")).to_be_visible(timeout=90_000)
    panel = page.locator(".suggest")
    panel.screenshot(path=f"{OUT}/02-valeurs-lues.png")
    # On décoche la fréquence cardiaque pour vérifier que seules les lignes cochées sont reprises
    panel.get_by_label("Reprendre Fréquence cardiaque moy.").uncheck()
    panel.get_by_role("button", name=re.compile(r"Reprendre \d+ valeur")).click()
    expect(page.get_by_label("Durée (minutes)")).to_have_value("25,5")
    expect(page.get_by_label(re.compile("^Inclinaison"))).to_have_value("3,5")
    expect(page.get_by_label(re.compile("^Fréquence cardiaque"))).to_have_value("")
    # Correction manuelle d'une valeur reprise : elle ne doit plus être marquée « lue sur photo »
    page.get_by_label(re.compile("^Vitesse moyenne")).fill("6,2")

    # ---------- Note vocale (micro simulé, 2 secondes)
    page.get_by_role("button", name="🎙️ Note vocale").click()
    page.wait_for_timeout(2300)
    page.get_by_role("button", name=re.compile("Arrêter")).click()
    expect(page.locator(".m-audio audio")).to_have_count(1, timeout=10_000)
    expect(page.locator(".m-tile img")).to_have_count(1)
    page.screenshot(path=f"{OUT}/03-formulaire-rempli.png", full_page=True)
    page.get_by_role("button", name="Enregistrer").click()
    page.get_by_role("button", name="Passer").click()

    page.locator(".session-card").first.click()
    expect(page.get_by_role("heading", name="Photos et notes vocales")).to_be_visible()
    expect(page.locator(".m-tile img")).to_have_count(1)
    expect(page.locator(".m-audio audio")).to_have_count(1)
    tags = page.locator(".tbl .src-tag")
    assert tags.count() == 2, f"attendu 2 mesures marquées 📷 (inclinaison, distance…), obtenu {tags.count()}"
    rows = page.locator(".tbl tr")
    speed = rows.filter(has_text="Vitesse moyenne")
    assert speed.locator(".src-tag").count() == 0, "valeur corrigée à la main marquée à tort comme lue sur photo"
    page.screenshot(path=f"{OUT}/04-detail.png", full_page=True)
    page.locator(".m-open").click()
    expect(page.locator(".lightbox img")).to_be_visible()
    page.screenshot(path=f"{OUT}/05-photo-agrandie.png")
    page.locator(".lightbox").click()

    # ---------- Compex : canaux lus sur la photo (lecteur déjà chargé)
    page.get_by_role("button", name="Séance").click()
    page.get_by_role("button", name=re.compile("Compex SP 8.0")).click()
    page.locator('input[type=file]:not([capture])').set_input_files(os.path.join(FIX, "compex.png"))
    expect(page.get_by_text("Valeurs lues sur la photo")).to_be_visible(timeout=60_000)
    page.locator(".suggest").get_by_role("button", name=re.compile("Reprendre")).click()
    vals = [page.get_by_label("Intensité").nth(i).input_value() for i in range(4)]
    assert vals == ["25", "27", "24", "26"], vals
    page.get_by_role("button", name="Enregistrer").click()
    page.get_by_role("button", name="Passer").click()

    # ---------- E-Motion : capture de l'application → zones et muscles
    page.get_by_role("button", name="Séance").click()
    page.get_by_role("button", name=re.compile("E-Motion")).click()
    page.locator('input[type=file]:not([capture])').set_input_files(os.path.join(FIX, "emotion-app.png"))
    expect(page.get_by_text("Valeurs lues sur la photo")).to_be_visible(timeout=60_000)
    page.locator(".suggest").get_by_role("button", name=re.compile("Reprendre")).click()
    expect(page.get_by_role("button", name="Abdominaux", exact=True)).to_have_attribute("aria-pressed", "true")
    expect(page.get_by_role("button", name="Fessiers", exact=True)).to_have_attribute("aria-pressed", "true")
    page.screenshot(path=f"{OUT}/06-emotion.png", full_page=True)
    page.get_by_role("button", name="Enregistrer").click()
    page.get_by_role("button", name="Passer").click()

    # ---------- Réglages : espace occupé
    page.get_by_role("button", name="Réglages").click()
    expect(page.get_by_text(re.compile(r"3 photo\(s\), 1 note\(s\) vocale\(s\)"))).to_be_visible()

    # ---------- Hors ligne : la lecture des photos marche encore (fichiers gardés en cache)
    ctx.set_offline(True)
    page.reload()
    page.get_by_role("button", name="Séance").click()
    page.get_by_role("button", name=re.compile("Tapis")).click()
    page.locator('input[type=file]:not([capture])').set_input_files(os.path.join(FIX, "tapis.jpg"))
    expect(page.get_by_text("Valeurs lues sur la photo")).to_be_visible(timeout=60_000)
    ctx.set_offline(False)
    browser.close()

assert not external, f"requêtes vers l'extérieur : {external[:5]}"
assert not errors, "\n".join(errors)
print("OK : parcours phase 2 réussi, captures dans", OUT)
