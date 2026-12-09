// Setzt die Darstellung (hell oder dunkel, Farbtheme) sowie Schriftgröße und Abstände im Menü, bevor die Seite gezeichnet wird – sonst blitzt
// beim Laden kurz die helle Ansicht auf. Die Auswahl selbst verwaltet src/theme.ts.
(function () {
  var choice = null;
  try {
    choice = window.localStorage.getItem("werkbank-darstellung");
  } catch {
    // Speicher gesperrt: Einstellung des Geräts verwenden
  }
  var dark =
    choice === "dunkel" ||
    (choice !== "hell" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dunkel" : "hell";
  // Farbtheme (src/colorTheme.ts); „werkbank“ ist ohne Attribut
  var farben = null;
  try {
    farben = window.localStorage.getItem("werkbank-farben");
  } catch {
    // Speicher gesperrt: Standardfarben
  }
  if (
    farben === "petrol" ||
    farben === "graphit" ||
    farben === "aubergine" ||
    farben === "kontrast"
  ) {
    document.documentElement.dataset.farben = farben;
  }
  // Schriftgröße im Menü (src/menuSize.ts); „normal“ ist ohne Attribut
  var menu = null;
  try {
    menu = window.localStorage.getItem("werkbank-menue-schrift");
  } catch {
    // Speicher gesperrt: normale Größe
  }
  if (menu === "klein" || menu === "gross" || menu === "sehr-gross") {
    document.documentElement.dataset.menu = menu;
  }
  // Abstände im Menü (src/menuSize.ts); „normal“ ist ohne Attribut
  var spacing = null;
  try {
    spacing = window.localStorage.getItem("werkbank-menue-abstand");
  } catch {
    // Speicher gesperrt: normale Abstände
  }
  if (spacing === "kompakt" || spacing === "weit") {
    document.documentElement.dataset.menuSpacing = spacing;
  }
  // Inhaltsbreite (src/layoutWidth.ts); „normal“ ist ohne Attribut
  var width = null;
  try {
    width = window.localStorage.getItem("werkbank-breite");
  } catch {
    // Speicher gesperrt: normale Breite
  }
  if (width === "breiter") {
    document.documentElement.dataset.breite = "breiter";
  }
})();
