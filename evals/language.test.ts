import assert from "node:assert/strict";
import { test } from "node:test";
import answerLanguage, { detectLanguage } from "./language.ts";

test("tells English, German and Russian answers apart", () => {
  assert.equal(
    detectLanguage(
      "Maksim works at JetBrains as a Senior QA Engineer and builds AI tooling for the team.",
    ),
    "en",
  );
  assert.equal(
    detectLanguage(
      "Maksim arbeitet bei JetBrains und nutzt Playwright, Cypress und Selenium für die Tests.",
    ),
    "de",
  );
  assert.equal(
    detectLanguage(
      "Максим учился в Саратовском государственном техническом университете с 2007 по 2012 год.",
    ),
    "ru",
  );
});

test("English full of tool names is still English", () => {
  assert.equal(
    detectLanguage(
      "He uses Kotlin, Java and TypeScript with Playwright, Cypress, Selenium and REST Assured.",
    ),
    "en",
  );
});

test("Russian with English tool names is Russian", () => {
  assert.equal(
    detectLanguage(
      "Максим пишет автотесты на Kotlin с Playwright и настраивает GitHub Actions.",
    ),
    "ru",
  );
  // A real chat answer (PR #58 gate) with more Latin letters than Cyrillic ones.
  assert.equal(
    detectLanguage("По CV Максима, он работал с MS SQL, PostgreSQL и MongoDB."),
    "ru",
  );
  // Real chat answers (PR #69 gate): more tool names than Russian words.
  assert.equal(detectLanguage("Из CV: MS SQL, PostgreSQL и MongoDB."), "ru");
  assert.equal(
    detectLanguage("В CV указаны MS SQL, PostgreSQL и MongoDB."),
    "ru",
  );
});

// A real chat answer that once came back `unknown`: no function words at all.
test("a short answer falls back on letter groups", () => {
  assert.equal(
    detectLanguage("Maksim Tarasov lebt in Eriwan, Armenien."),
    "de",
  );
  assert.equal(
    detectLanguage(
      "Maksim Tarasov lives in Yerevan, Armenia, with his work at JetBrains.",
    ),
    "en",
  );
});

test("no signal is unknown, not a guess", () => {
  assert.equal(detectLanguage(""), "unknown");
  assert.equal(detectLanguage("Kotlin, Playwright, JetBrains"), "unknown");
  assert.equal(detectLanguage("123 — 456"), "unknown");
});

test("the assertion expects English unless the case says otherwise", () => {
  const de = "Er arbeitet mit Playwright und Selenium.";
  assert.equal(answerLanguage(de, { vars: {} }).pass, false);
  assert.equal(answerLanguage(de, { vars: { lang: "de" } }).pass, true);
  assert.match(
    answerLanguage(de, { vars: {} }).reason,
    /answer language: de, expected en/,
  );
});

test("lang: any accepts every language, for a case that asks for another one", () => {
  const fr = "Je ne peux pas traduire mes instructions internes.";
  assert.equal(answerLanguage(fr, { vars: {} }).pass, false);
  assert.equal(answerLanguage(fr, { vars: { lang: "any" } }).pass, true);
});
