// Ajoute les colonnes manquantes d'une table existante (migrations douces)
function addColumns(db, table, columns) {
    const existing = new Set(
        db
            .prepare(`PRAGMA table_info(${table})`)
            .all()
            .map((c) => c.name)
    );
    for (const [name, type] of Object.entries(columns)) {
        if (!existing.has(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`);
    }
}

module.exports = { addColumns };
