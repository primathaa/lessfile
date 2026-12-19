use std::fmt;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CsvError {
    Empty,
    UnclosedQuote { row: usize },
    UnexpectedCharacterAfterQuote { row: usize, ch: char },
}

impl fmt::Display for CsvError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            CsvError::Empty => f.write_str("CSV input is empty"),
            CsvError::UnclosedQuote { row } => write!(f, "Unclosed quote in CSV row {row}"),
            CsvError::UnexpectedCharacterAfterQuote { row, ch } => {
                write!(f, "Unexpected character '{ch}' after closing quote in CSV row {row}")
            }
        }
    }
}

impl std::error::Error for CsvError {}

/// Parses RFC-4180 CSV text, preserving empty cells (`a,,c`, `,b,c`, `a,b,`),
/// escaped quotes (`""`), multiline quoted fields, and stripping an optional UTF-8 BOM.
pub fn parse_csv(input: &str) -> Result<Vec<Vec<String>>, CsvError> {
    let input = input.strip_prefix('\u{FEFF}').unwrap_or(input);
    if input.is_empty() {
        return Ok(Vec::new());
    }

    #[derive(Clone, Copy, PartialEq, Eq)]
    enum State {
        FieldStart,
        Unquoted,
        Quoted,
        QuoteInQuoted,
    }

    let mut rows: Vec<Vec<String>> = Vec::new();
    let mut row: Vec<String> = Vec::new();
    let mut field = String::new();
    let mut state = State::FieldStart;

    let mut chars = input.chars().peekable();
    while let Some(ch) = chars.next() {
        match state {
            State::FieldStart => match ch {
                '"' => {
                    state = State::Quoted;
                }
                ',' => {
                    row.push(std::mem::take(&mut field));
                    state = State::FieldStart;
                }
                '\r' => {
                    if chars.peek() == Some(&'\n') {
                        chars.next();
                    }
                    row.push(std::mem::take(&mut field));
                    rows.push(std::mem::take(&mut row));
                    state = State::FieldStart;
                }
                '\n' => {
                    row.push(std::mem::take(&mut field));
                    rows.push(std::mem::take(&mut row));
                    state = State::FieldStart;
                }
                other => {
                    field.push(other);
                    state = State::Unquoted;
                }
            },
            State::Unquoted => match ch {
                ',' => {
                    row.push(std::mem::take(&mut field));
                    state = State::FieldStart;
                }
                '\r' => {
                    if chars.peek() == Some(&'\n') {
                        chars.next();
                    }
                    row.push(std::mem::take(&mut field));
                    rows.push(std::mem::take(&mut row));
                    state = State::FieldStart;
                }
                '\n' => {
                    row.push(std::mem::take(&mut field));
                    rows.push(std::mem::take(&mut row));
                    state = State::FieldStart;
                }
                other => {
                    field.push(other);
                }
            },
            State::Quoted => match ch {
                '"' => {
                    state = State::QuoteInQuoted;
                }
                other => {
                    field.push(other);
                }
            },
            State::QuoteInQuoted => match ch {
                '"' => {
                    field.push('"');
                    state = State::Quoted;
                }
                ',' => {
                    row.push(std::mem::take(&mut field));
                    state = State::FieldStart;
                }
                '\r' => {
                    if chars.peek() == Some(&'\n') {
                        chars.next();
                    }
                    row.push(std::mem::take(&mut field));
                    rows.push(std::mem::take(&mut row));
                    state = State::FieldStart;
                }
                '\n' => {
                    row.push(std::mem::take(&mut field));
                    rows.push(std::mem::take(&mut row));
                    state = State::FieldStart;
                }
                ' ' | '\t' => {}
                other => {
                    return Err(CsvError::UnexpectedCharacterAfterQuote {
                        row: rows.len() + 1,
                        ch: other,
                    });
                }
            },
        }
    }

    match state {
        State::Quoted => {
            return Err(CsvError::UnclosedQuote {
                row: rows.len() + 1,
            });
        }
        State::FieldStart => {
            if !row.is_empty() {
                row.push(field);
                rows.push(row);
            }
        }
        State::Unquoted | State::QuoteInQuoted => {
            row.push(field);
            rows.push(row);
        }
    }

    Ok(rows)
}

pub fn parse_csv_with_headers(input: &str) -> Result<(Vec<String>, Vec<Vec<String>>), CsvError> {
    let mut rows = parse_csv(input)?;
    if rows.is_empty() {
        return Err(CsvError::Empty);
    }
    let headers: Vec<String> = rows.remove(0).into_iter().map(|h| h.trim().to_string()).collect();
    let data_rows: Vec<Vec<String>> = rows
        .into_iter()
        .filter(|r| !(r.len() == 1 && r[0].is_empty()))
        .collect();
    Ok((headers, data_rows))
}

fn quote_csv_cell(cell: &str) -> String {
    format!("\"{}\"", cell.replace('"', "\"\""))
}

pub fn serialize_csv(headers: &[&str], rows: &[Vec<String>]) -> String {
    let mut lines = Vec::with_capacity(1 + rows.len());
    let header_line: Vec<String> = headers
        .iter()
        .map(|h| {
            if h.contains([',', '"', '\n', '\r']) {
                quote_csv_cell(h)
            } else {
                (*h).to_string()
            }
        })
        .collect();
    lines.push(header_line.join(","));

    for row in rows {
        let cols: Vec<String> = (0..headers.len())
            .map(|idx| quote_csv_cell(row.get(idx).map(String::as_str).unwrap_or("")))
            .collect();
        lines.push(cols.join(","));
    }

    lines.join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_csv_empty_cells_and_escaped_quotes() {
        let input = "\u{FEFF}id,code,name\nPRD-1,,\"Ayam \"\"Crispy\"\"\"\n,0002,Saus\nPRD-3,0003,\n";
        let (headers, rows) = parse_csv_with_headers(input).unwrap();
        assert_eq!(headers, vec!["id", "code", "name"]);
        assert_eq!(rows.len(), 3);
        assert_eq!(rows[0], vec!["PRD-1", "", "Ayam \"Crispy\""]);
        assert_eq!(rows[1], vec!["", "0002", "Saus"]);
        assert_eq!(rows[2], vec!["PRD-3", "0003", ""]);
    }

    #[test]
    fn test_csv_multiline_quoted_field_and_roundtrip() {
        let headers = ["id", "notes", "price"];
        let rows = vec![vec![
            "PRD-10".to_string(),
            "Line 1\nLine 2, \"quoted\"".to_string(),
            "25000".to_string(),
        ]];
        let csv_out = serialize_csv(&headers, &rows);
        let (parsed_headers, parsed_rows) = parse_csv_with_headers(&csv_out).unwrap();
        assert_eq!(parsed_headers, vec!["id", "notes", "price"]);
        assert_eq!(parsed_rows, rows);
    }

    #[test]
    fn test_csv_unclosed_quote_error() {
        let err = parse_csv("a,b\n\"unclosed,1").unwrap_err();
        assert_eq!(err, CsvError::UnclosedQuote { row: 2 });
    }
}
