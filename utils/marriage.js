/*
==================================================
MARIAGE (/mariage)
- Demande en mariage avec une bague (payée par celui qui demande,
  seulement si la demande est acceptée ; l'argent est détruit)
- Les mariés partagent un compte joint : chacun peut y déposer
  et en retirer. Il est soumis à l'impôt sur la fortune.
- Le divorce coûte le prix de la bague à celui qui le demande ;
  le compte joint est partagé à parts égales (en banque)
==================================================
*/

const RINGS = {
    argent: { emoji: "💍", name: "Bague en argent", price: 100_000 },
    or: { emoji: "💛", name: "Bague en or", price: 1_000_000 },
    diamant: { emoji: "💎", name: "Bague en diamant", price: 10_000_000 },
    etoile: { emoji: "🌠", name: "Bague « Étoile filante »", price: 50_000_000 }
};

const MARRIAGE = {
    PROPOSAL_TIME: 10 * 60 * 1000, // temps pour répondre à une demande
    DIVORCE_MIN_FEE: 100_000
};

const isRing = (id) => Object.hasOwn(RINGS, id);
const divorceFee = (ringId) => Math.max(MARRIAGE.DIVORCE_MIN_FEE, RINGS[ringId]?.price ?? 0);

// Impôt du compte joint : chaque moitié est imposée comme le patrimoine d'un des mariés
const jointTax = (balance, taxOf) => 2 * taxOf(Math.floor(balance / 2));

module.exports = { RINGS, MARRIAGE, isRing, divorceFee, jointTax };
