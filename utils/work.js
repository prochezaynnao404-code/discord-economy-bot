/*
==================================================
TRAVAIL (/work)
- Une épreuve tirée au hasard : recopier un mot, remettre
  un mot dans l'ordre, ou un calcul mental (boutons)
- Carrière : chaque service réussi compte, les grades
  augmentent le salaire
- Réponse rapide : prime en plus
- Service raté : on peut retenter plus tôt (cooldown réduit)
==================================================
*/

const { pick, randInt, shuffle } = require("./helpers");

const WORK = {
    FAIL_COOLDOWN: 15 * 60 * 1000, // attente après un service raté
    FAST_RATIO: 0.4, // répondre dans les premiers 40 % du temps = rapide
    FAST_BONUS: 0.2 // prime de rapidité
};

// shifts : services réussis nécessaires ; bonus : sur le salaire de base
const GRADES = [
    { name: "Stagiaire", emoji: "🎒", shifts: 0, bonus: 0 },
    { name: "Employé", emoji: "👔", shifts: 10, bonus: 0.1 },
    { name: "Confirmé", emoji: "📈", shifts: 30, bonus: 0.2 },
    { name: "Expert", emoji: "🎯", shifts: 75, bonus: 0.3 },
    { name: "Chef d'équipe", emoji: "🧭", shifts: 150, bonus: 0.45 },
    { name: "Directeur", emoji: "👑", shifts: 300, bonus: 0.6 }
];

const JOBS = [
    { name: "🚕 Chauffeur", words: ["LIVRAISON", "CARBURANT", "ITINERAIRE", "PASSAGER", "EMBOUTEILLAGE"] },
    { name: "💻 Développeur", words: ["JAVASCRIPT", "SERVEUR", "FONCTION", "VARIABLE", "DEPLOIEMENT"] },
    { name: "👮 Policier", words: ["ARRESTATION", "ENQUETE", "PATROUILLE", "MENOTTES", "TEMOIN"] },
    { name: "👨‍🍳 Cuisinier", words: ["CUISINE", "CASSEROLE", "RECETTE", "FOURNEAU", "ASSAISONNEMENT"] },
    { name: "🧑‍⚕️ Médecin", words: ["ORDONNANCE", "DIAGNOSTIC", "STETHOSCOPE", "PANSEMENT", "VACCIN"] },
    { name: "🧑‍🏫 Professeur", words: ["TABLEAU", "CORRECTION", "DICTEE", "CARTABLE", "INTERROGATION"] },
    { name: "🧑‍🌾 Agriculteur", words: ["TRACTEUR", "MOISSON", "SEMENCE", "POTAGER", "ARROSAGE"] },
    { name: "🧑‍🚒 Pompier", words: ["INCENDIE", "SAUVETAGE", "ECHELLE", "SIRENE", "EXTINCTEUR"] }
];

// Grade actuel et prochain grade pour un nombre de services réussis
function gradeFor(shifts) {
    let index = 0;
    for (let i = 0; i < GRADES.length; i++) if (shifts >= GRADES[i].shifts) index = i;
    return { ...GRADES[index], index, next: GRADES[index + 1] || null };
}

// Majuscules sans accents ni espaces : "Dictée " -> "DICTEE"
function normalize(text) {
    return String(text).normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, "").toUpperCase();
}

function scramble(word) {
    for (let i = 0; i < 10; i++) {
        const mixed = shuffle([...word]).join("");
        if (mixed !== word) return mixed;
    }
    return [...word].reverse().join("");
}

function mathChallenge() {
    const op = pick(["+", "-", "×"]);
    let a, b, answer;
    if (op === "×") {
        a = randInt(3, 12);
        b = randInt(3, 12);
        answer = a * b;
    } else if (op === "+") {
        a = randInt(15, 99);
        b = randInt(15, 99);
        answer = a + b;
    } else {
        a = randInt(40, 150);
        b = randInt(10, a - 5);
        answer = a - b;
    }
    const choices = new Set([answer]);
    while (choices.size < 4) {
        const wrong = answer + pick([-1, 1]) * randInt(1, 12);
        if (wrong >= 0) choices.add(wrong);
    }
    return { question: `${a} ${op} ${b}`, answer: String(answer), choices: shuffle([...choices]).map(String) };
}

// Épreuve aléatoire pour un service
function makeChallenge() {
    const job = pick(JOBS);
    const kind = pick(["copy", "copy", "anagram", "math"]);
    if (kind === "math") {
        const m = mathChallenge();
        return {
            kind,
            job: job.name,
            time: 12_000,
            prompt: `Encaisse le client : combien font **${m.question}** ?`,
            answer: m.answer,
            choices: m.choices
        };
    }
    const word = pick(job.words);
    if (kind === "anagram") {
        return {
            kind,
            job: job.name,
            time: 25_000,
            prompt: `Remets les lettres dans l'ordre :\n\`${scramble(word)}\``,
            answer: word
        };
    }
    return { kind, job: job.name, time: 12_000, prompt: `Tape rapidement :\n\`${word}\``, answer: word };
}

function checkAnswer(challenge, input) {
    return normalize(input) === normalize(challenge.answer);
}

function isFast(challenge, elapsedMs) {
    return elapsedMs <= challenge.time * WORK.FAST_RATIO;
}

// Salaire avant bonus de niveau et du bar : base × (1 + bonus additionnés)
function workPay(base, { businessBonus = 0, gradeBonus = 0, fast = false } = {}) {
    return Math.floor(base * (1 + businessBonus + gradeBonus + (fast ? WORK.FAST_BONUS : 0)));
}

// Barre de progression vers le prochain grade
function careerBar(shifts, size = 10) {
    const grade = gradeFor(shifts);
    if (!grade.next) return `${grade.emoji} **${grade.name}** · grade maximum`;
    const span = grade.next.shifts - grade.shifts;
    const done = shifts - grade.shifts;
    const filled = Math.round((done / span) * size);
    return (
        `${grade.emoji} **${grade.name}** \`${"█".repeat(filled)}${"░".repeat(size - filled)}\` ` +
        `${shifts}/${grade.next.shifts} → ${grade.next.emoji} ${grade.next.name}`
    );
}

module.exports = {
    WORK,
    GRADES,
    JOBS,
    gradeFor,
    normalize,
    scramble,
    makeChallenge,
    checkAnswer,
    isFast,
    workPay,
    careerBar
};
