use std::collections::BTreeMap;

use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use super::storage_error;
use crate::domain::{
    AppError,
    grades::{validate_name, validate_percent},
};

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Assumptions {
    pub target: Option<u32>,
    pub letter_goal: Option<String>,
    pub common: Option<u32>,
    pub individual: BTreeMap<Uuid, u32>,
}

#[derive(Deserialize, Serialize)]
pub struct ScenarioInput {
    pub name: String,
    pub assumptions: Assumptions,
}

#[derive(Serialize)]
pub struct Scenario {
    pub id: Uuid,
    #[serde(flatten)]
    pub input: ScenarioInput,
}

pub fn list(db: &Connection, course: Uuid) -> Result<Vec<Scenario>, AppError> {
    let mut statement = db.prepare(
        "SELECT id, name, assumptions FROM grade_scenarios WHERE course_id=?1 ORDER BY name COLLATE NOCASE, id",
    ).map_err(storage_error)?;
    statement
        .query_map([course.to_string()], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
            ))
        })
        .map_err(storage_error)?
        .map(|row| {
            let (id, name, assumptions) = row.map_err(storage_error)?;
            Ok(Scenario {
                id: id.parse().map_err(|_| AppError::Storage)?,
                input: ScenarioInput {
                    name,
                    assumptions: serde_json::from_str(&assumptions)
                        .map_err(|_| AppError::Storage)?,
                },
            })
        })
        .collect()
}

pub fn save(
    db: &Connection,
    course: Uuid,
    id: Option<Uuid>,
    mut input: ScenarioInput,
) -> Result<Scenario, AppError> {
    input.name = validate_name(&input.name)?;
    validate_percent(input.assumptions.target, "target")?;
    validate_percent(input.assumptions.common, "common")?;
    for &value in input.assumptions.individual.values() {
        validate_percent(Some(value), "individual")?;
    }
    let assumptions = serde_json::to_string(&input.assumptions).map_err(|_| AppError::Storage)?;
    let id = if let Some(id) = id {
        let updated = db
            .execute(
                "UPDATE grade_scenarios SET name=?3, assumptions=?4 WHERE course_id=?1 AND id=?2",
                params![course.to_string(), id.to_string(), input.name, assumptions],
            )
            .map_err(storage_error)?;
        if updated == 0 {
            return Err(AppError::NotFound);
        }
        id
    } else {
        let id = Uuid::new_v4();
        db.execute(
            "INSERT INTO grade_scenarios (course_id, id, name, assumptions) VALUES (?1, ?2, ?3, ?4)",
            params![course.to_string(), id.to_string(), input.name, assumptions],
        ).map_err(storage_error)?;
        id
    };
    Ok(Scenario { id, input })
}

pub fn remove(db: &Connection, course: Uuid, id: Uuid) -> Result<(), AppError> {
    db.execute(
        "DELETE FROM grade_scenarios WHERE course_id=?1 AND id=?2",
        params![course.to_string(), id.to_string()],
    )
    .map_err(storage_error)?;
    Ok(())
}
