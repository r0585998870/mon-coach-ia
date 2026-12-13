"""
Test de bout en bout dans un vrai navigateur (Chromium, format téléphone Android).
Pré-requis : `npm run build && npm run preview` (port 4173) puis :
    python3 tests/e2e/parcours.py
Vérifie : questionnaire, création d'une séance, rechargement HORS LIGNE (service worker),
modification, filtres de l'historique, export, absence d'erreurs JavaScript.
"""
import os, sys, re
from playwright.sync_api import sync_playwright, expect

URL = os.environ.get("APP_URL", "http://localhost:4173/")
OUT = os.environ.get("SHOTS", "/tmp/shots")
os.makedirs(OUT, exist_ok=True)
errors = []

with sync_playwright() as p:
    browser = p.chromium.launch()
    ctx = browser.new_context(**p.devices["Pixel 7"], locale="fr-FR", timezone_id="Europe/Paris")
    page = ctx.new_page()
    page.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))
    page.on("console", lambda m: m.type == "error" and errors.append(f"console: {m.text}"))

    page.goto(URL)
    # Questionnaire de sécurité
    expect(page.get_by_role("heading", name="Avant de commencer")).to_be_visible()
    page.screenshot(path=f"{OUT}/01-questionnaire.png", full_page=True)
    for fs in page.locator("fieldset.q").all():
        fs.get_by_role("button", name="Non").click()
    page.get_by_role("button", name="Continuer").click()
    page.get_by_role("button", name="J’ai compris").click()

    # Accueil vide
    expect(page.get_by_text("Aucune séance pour l’instant.")).to_be_visible()
    page.screenshot(path=f"{OUT}/02-accueil-vide.png", full_page=True)

    # Nouvelle séance Compex
    page.get_by_role("button", name="+ Nouvelle séance").click()
    page.get_by_role("button", name=re.compile("Compex SP 8.0")).click()
    page.get_by_label("Durée (minutes)").fill("25")
    page.get_by_label("Programme").fill("Endurance")
    intens = page.get_by_label("Intensité")
    intens.nth(0).fill("32")
    intens.nth(1).fill("35")
    page.get_by_role("button", name="Quadriceps").click()
    page.locator("fieldset.scale").nth(0).get_by_role("button", name="6", exact=True).click()
    page.locator("fieldset.scale").nth(1).get_by_role("button", name="7", exact=True).click()
    expect(page.get_by_text("Douleur élevée")).to_be_visible()  # avertissement de sécurité
    page.locator("fieldset.scale").nth(1).get_by_role("button", name="1", exact=True).click()
    page.get_by_label("Commentaire").fill("Test automatique de bout en bout")
    page.screenshot(path=f"{OUT}/03-formulaire.png", full_page=True)
    page.get_by_role("button", name="Enregistrer").click()
    expect(page.get_by_text("Séance enregistrée sur cet appareil")).to_be_visible()
    page.get_by_placeholder("ex. jambes lourdes").fill("Bonne sensation")
    page.get_by_role("button", name="Terminer").click()
    expect(page.get_by_text("Endurance").first).to_be_visible()
    page.screenshot(path=f"{OUT}/04-accueil.png", full_page=True)

    # Attendre que le service worker contrôle la page, puis couper le réseau et recharger
    page.wait_for_function("navigator.serviceWorker && navigator.serviceWorker.ready.then(() => true)")
    page.reload()
    page.wait_for_function("navigator.serviceWorker.controller !== null")
    ctx.set_offline(True)
    page.reload()
    expect(page.get_by_text("Endurance").first).to_be_visible()
    page.screenshot(path=f"{OUT}/05-hors-ligne-apres-rechargement.png", full_page=True)

    # Hors ligne : créer une seconde séance (vélo) et la modifier
    page.get_by_role("button", name="+ Nouvelle séance").click()
    page.get_by_role("button", name=re.compile("Vélo")).click()
    page.get_by_label("Durée (minutes)").fill("30")
    page.get_by_label(re.compile("^Distance")).fill("9,5")
    page.get_by_role("button", name="Enregistrer").click()
    page.get_by_role("button", name="Passer").click()

    page.get_by_role("button", name="Historique").click()
    expect(page.get_by_text("2 séance(s)")).to_be_visible()
    page.get_by_label("Appareil").select_option("velo")
    expect(page.get_by_text("1 séance(s)")).to_be_visible()
    page.locator(".session-card").first.click()
    expect(page.get_by_text("9,5 km")).to_be_visible()
    page.get_by_role("button", name="Modifier").click()
    page.get_by_label("Programme").fill("Fractionné")
    page.get_by_role("button", name="Enregistrer").click()
    expect(page.get_by_role("heading", name=re.compile("Fractionné"))).to_be_visible()
    page.screenshot(path=f"{OUT}/06-detail.png", full_page=True)

    # Fermeture complète et réouverture hors ligne
    page.close()
    page = ctx.new_page()
    page.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))
    page.goto(URL + "#/historique")
    expect(page.get_by_text("2 séance(s)")).to_be_visible()
    expect(page.get_by_text("Fractionné")).to_be_visible()
    ctx.set_offline(False)

    # Export
    page.get_by_role("button", name="Réglages").click()
    with page.expect_download() as dl:
        page.get_by_role("button", name="Exporter (CSV / Excel)").click()
    path = dl.value.path()
    content = open(path, encoding="utf-8-sig").read()
    assert "Fractionné" in content and "Endurance" in content, content
    page.screenshot(path=f"{OUT}/07-reglages.png", full_page=True)

    # Manifest PWA
    manifest = page.evaluate("fetch('manifest.webmanifest').then(r => r.json())")
    assert manifest["display"] == "standalone" and manifest["lang"] == "fr"

    browser.close()

if errors:
    print("ERREURS JS :", *errors, sep="\n  ")
    sys.exit(1)
print("Parcours complet OK — captures dans", OUT)
