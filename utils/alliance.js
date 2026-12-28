const { dailyCap, roundUp, stableIndex, CONTRACT_CLICKS, CONTRACT_MIN_RATE } = require("./factory");

/*
==================================================
CONTRATS COMMUNS : RÈGLES
- Une fois par semaine (lundi à dimanche), 2 ou 3 entreprises s'associent
- Chacune a sa part à livrer, calculée sur sa propre production : une petite
  usine compte autant qu'une grande. L'effort 1 = toute sa part livrée
- On peut aider les autres jusqu'à MAX_EFFORT fois sa part
- Réussi quand la somme des efforts atteint le nombre d'associés ; chacun est
  payé selon son effort. Raté le dimanche soir : les caisses sont rendues
==================================================
*/

const ALLIANCE = { MIN: 2, MAX: 3, SECONDS: 6 * 60 * 60, REWARD: 0.75, MAX_EFFORT: 1.5 };

const PROJECTS = [
    "un paquebot de croisière",
    "un parc d'attractions",
    "une station de métro",
    "un stade olympique",
    "un village de vacances",
    "une base polaire",
    "un studio de cinéma géant",
    "un train à grande vitesse"
];

const projectName = (id) => PROJECTS[stableIndex(`contrat|${id}`, PROJECTS.length)];

// Part d'une usine : { goal (caisses), reward ($ pour un effort de 1) }
function memberShare({ steady, level, stars }) {
    const rate = Math.max(CONTRACT_MIN_RATE, steady.perSecond + steady.perClick * CONTRACT_CLICKS);
    return {
        goal: roundUp(rate * ALLIANCE.SECONDS),
        reward: Math.round((dailyCap(level, stars) * ALLIANCE.REWARD) / 100) * 100
    };
}

const effortOf = ({ delivered, goal }) => delivered / goal;
const totalEffort = (members) => members.reduce((sum, m) => sum + effortOf(m), 0);

// Caisses que ce membre peut encore livrer
function crateRoom(members, me) {
    const effort = Math.min(ALLIANCE.MAX_EFFORT - effortOf(me), members.length - totalEffort(members));
    return Math.max(0, effort * me.goal);
}

module.exports = { ALLIANCE, projectName, memberShare, effortOf, totalEffort, crateRoom };
