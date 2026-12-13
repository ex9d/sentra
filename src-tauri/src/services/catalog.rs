use crate::error::{AppError, Result};
use rusqlite::{Connection, OpenFlags, params};
use serde_json::{Value, json};
use std::path::Path;

pub struct Catalog {
    connection: Connection,
}

impl Catalog {
    pub fn open(path: &Path) -> Result<Self> {
        let connection = Connection::open_with_flags(
            path,
            OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
        )?;
        connection.pragma_update(None, "query_only", true)?;
        Ok(Self { connection })
    }

    pub fn count(&self) -> Result<u64> {
        Ok(self
            .connection
            .query_row("SELECT COUNT(*) FROM items", [], |row| row.get(0))?)
    }

    pub fn search(&self, query: &str, limit: u32, offset: u32) -> Result<Vec<Value>> {
        if query.len() > 200 || offset > 1_000_000 {
            return Err(AppError::InvalidInput(
                "Catalog search is outside the supported range".into(),
            ));
        }
        let escaped = query
            .replace('^', "^^")
            .replace('%', "^%")
            .replace('_', "^_");
        let mut statement = self.connection.prepare_cached("SELECT AssetId, Name, COALESCE(Description,''), COALESCE(AssetTypeId,0), COALESCE(IsLimited,0), COALESCE(IsLimitedUnique,0), COALESCE(PriceInRobux,0), COALESCE(IsForSale,0), COALESCE(Sales,0) FROM items WHERE Name LIKE ?1 ESCAPE '^' ORDER BY CASE WHEN Name LIKE ?2 ESCAPE '^' THEN 0 ELSE 1 END, Sales DESC, AssetId LIMIT ?3 OFFSET ?4")?;
        let entries = statement.query_map(
            params![
                format!("%{escaped}%"),
                format!("{escaped}%"),
                limit.clamp(1, 50_000),
                offset
            ],
            row_item,
        )?;
        entries
            .collect::<std::result::Result<_, _>>()
            .map_err(Into::into)
    }

    pub fn item(&self, identifier: i64) -> Result<Option<Value>> {
        let mut statement = self.connection.prepare_cached("SELECT AssetId, Name, COALESCE(Description,''), COALESCE(AssetTypeId,0), COALESCE(IsLimited,0), COALESCE(IsLimitedUnique,0), COALESCE(PriceInRobux,0), COALESCE(IsForSale,0), COALESCE(Sales,0) FROM items WHERE AssetId = ?1")?;
        let mut entries = statement.query_map([identifier], row_item)?;
        entries.next().transpose().map_err(Into::into)
    }

    pub fn sales(&self, identifiers: &[i64]) -> Result<Value> {
        if identifiers.len() > 5000 {
            return Err(AppError::InvalidInput("Too many catalog IDs".into()));
        }
        let mut output = serde_json::Map::new();
        let mut statement = self
            .connection
            .prepare_cached("SELECT COALESCE(Sales,0) FROM items WHERE AssetId = ?1")?;
        for identifier in identifiers {
            match statement.query_row([identifier], |row| row.get::<_, i64>(0)) {
                Ok(sales) => {
                    output.insert(identifier.to_string(), json!(sales));
                }
                Err(rusqlite::Error::QueryReturnedNoRows) => {}
                Err(error) => return Err(error.into()),
            }
        }
        Ok(Value::Object(output))
    }
}

fn row_item(row: &rusqlite::Row<'_>) -> rusqlite::Result<Value> {
    Ok(
        json!({"AssetId":row.get::<_,i64>(0)?,"Name":row.get::<_,String>(1)?,"Description":row.get::<_,String>(2)?,"AssetTypeId":row.get::<_,i64>(3)?,"IsLimited":row.get::<_,i64>(4)? != 0,"IsLimitedUnique":row.get::<_,i64>(5)? != 0,"PriceInRobux":row.get::<_,i64>(6)?,"IsForSale":row.get::<_,i64>(7)? != 0,"Sales":row.get::<_,i64>(8)?}),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn searches_the_bundled_catalog_without_interpreting_sql_or_wildcards() {
        let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../assets/lists/roblox_items.db");
        let catalog = Catalog::open(&path).unwrap();
        assert!(catalog.count().unwrap() > 1000);
        assert!(!catalog.search("hat", 3, 0).unwrap().is_empty());
        assert!(catalog.search("' OR 1=1 --", 3, 0).unwrap().is_empty());
        assert!(
            catalog
                .search("%", 3, 0)
                .unwrap()
                .iter()
                .all(|item| item["Name"].as_str().unwrap().contains('%'))
        );
    }
}
