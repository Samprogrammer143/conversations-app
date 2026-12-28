// Some apps have one tool for everything: a query goes in, and it may read or change. Whether it only
// reads is then in the query, not in the tool. This says so only when it is certain, from the text alone:
// one statement that reads, no word that could change anything, and no function that isn't known to only
// read. Anything else is as it always was: something that may change things. Where the database can be
// told to refuse every change for this one query, it is told so, too.

import type { AppTool } from "./apps.ts";

const FIRST = new Set("select with table values show explain".split(" "));
/** Never in a statement that only reads, in any database (as a name of its own: "updated_at" is another word). */
const CHANGES = new Set("into insert update delete merge lock share upsert analyze analyse".split(" "));
/** Where statements can follow each other without a sign between them, or the database can't be told to refuse. */
const COMMANDS = new Set("create alter drop truncate rename grant revoke deny copy call do exec execute prepare deallocate set reset use vacuum refresh reindex cluster notify listen begin commit rollback savepoint start declare import export load attach detach pragma install kill shutdown backup restore bulk openrowset opendatasource openquery outfile dumpfile handler flush purge optimize repair waitfor print raiserror go".split(" "));
/** Words that may stand before a bracket without being a function. */
const BEFORE = new Set("in and or not on as from join where having by select exists any all some values over filter using union except intersect when then else case limit offset between like ilike is distinct lateral with recursive array row rollup cube sets materialized interval top group window partition varchar char character varying nvarchar nchar numeric decimal float bit time timestamp timestamptz".split(" "));
const READS = new Set(
  `count sum avg min max coalesce nullif ifnull isnull nvl if iif greatest least lower upper initcap length len char_length character_length octet_length trim ltrim rtrim btrim substring substr left right
  position strpos instr charindex locate replace split_part concat concat_ws format lpad rpad to_char to_date to_timestamp to_number date_trunc date_part date_bin extract age now current_date current_timestamp
  localtimestamp getdate getutcdate curdate date datetime year quarter month week day hour minute second dayofweek dayofyear weekday strftime julianday unixepoch date_format datediff dateadd datepart datename date_add
  date_sub date_diff timestampdiff timestampadd timestamp_trunc timestamp_diff timestamp_add timestamp_sub from_unixtime unix_timestamp make_date make_timestamp make_interval round floor ceil ceiling trunc abs mod
  power pow sqrt sign ln log log10 exp random width_bucket cast try_cast safe_cast convert try_convert typeof
  string_agg array_agg group_concat listagg json_agg jsonb_agg json_object_agg jsonb_object_agg json_build_object jsonb_build_object json_build_array jsonb_build_array json_object json_array json_array_length
  jsonb_array_length json_array_elements jsonb_array_elements json_array_elements_text jsonb_array_elements_text json_object_keys jsonb_object_keys json_each jsonb_each json_each_text jsonb_each_text
  json_extract json_extract_path json_extract_path_text jsonb_extract_path jsonb_extract_path_text json_value json_query json_typeof jsonb_typeof json_type json_valid to_json to_jsonb row_to_json jsonb_pretty
  jsonb_path_exists jsonb_path_query jsonb_path_query_array jsonb_path_query_first jsonb_strip_nulls regexp_replace regexp_match regexp_matches regexp_like regexp_count regexp_substr regexp_split_to_array regexp_split_to_table
  string_to_array string_to_table array_to_string unnest array_length array_position array_remove array_append array_cat array_upper array_lower cardinality generate_series
  row_number rank dense_rank percent_rank cume_dist ntile lag lead first_value last_value nth_value percentile_cont percentile_disc mode median stddev stddev_pop stddev_samp variance var_pop var_samp corr
  bool_and bool_or every any_value countif count_if sumif avgif approx_count_distinct grouping
  similarity word_similarity to_tsvector to_tsquery plainto_tsquery phraseto_tsquery websearch_to_tsquery ts_rank ts_rank_cd ts_headline
  version current_database current_schema to_regclass pg_size_pretty pg_total_relation_size pg_relation_size pg_table_size pg_indexes_size pg_database_size obj_description col_description format_type
  pg_get_viewdef pg_get_functiondef pg_get_indexdef pg_get_constraintdef pg_get_triggerdef pg_get_expr pg_get_function_arguments pg_get_function_result has_table_privilege has_schema_privilege`
    .split(/\s+/)
    .filter(Boolean),
);
/** Where a database keeps its own passwords. */
const HIDDEN = /^(pg_authid|pg_shadow|pg_user_mappings?|pg_largeobject)$/;
const LONGEST = 20_000;

/**
 * The query without its comments and its last ";", if it is certain that it only reads; otherwise null.
 * `postgres`: it goes to a Postgres database, which is also told to refuse every change.
 */
export function readingSql(text: string, postgres: boolean): string | null {
  if (text.length > LONGEST) return null;
  let out = "";
  let ended = false;
  const words: { t: string; quoted?: boolean }[] = [];
  const not = (t: string) => CHANGES.has(t) || HIDDEN.test(t) || (!postgres && COMMANDS.has(t));
  for (let i = 0; i < text.length; ) {
    const rest = text.slice(i);
    const space = /^[ \t\r\n]+/.exec(rest)?.[0];
    if (space) {
      out += " ";
      i += space.length;
      continue;
    }
    // (With nothing after the two dashes, or no space, some databases read them as something else.)
    if (rest.startsWith("--")) {
      if (!/^--[ \t\r\n]/.test(rest)) return null;
      const line = /^[^\r\n]*/.exec(rest)![0];
      out += " ";
      i += line.length;
      continue;
    }
    if (ended) return null;
    if (rest[0] === ";") {
      ended = true;
      i++;
      continue;
    }
    if (rest[0] === "'" || rest[0] === '"' || rest[0] === "`") {
      const q = rest[0];
      let end = 1;
      for (; ; end++) {
        const at = rest.indexOf(q, end);
        if (at < 0) return null;
        end = at;
        if (rest[at + 1] !== q) break;
        end++;
      }
      const whole = rest.slice(0, end + 1);
      // (A backslash can carry a text past its end in some databases, or in how some are set.)
      if (whole.includes("\0") || (postgres ? whole.includes(`\\${q}`) : whole.includes("\\"))) return null;
      // (E'…', U&"…" and the like are read by rules of their own.)
      if (/[\p{L}\p{N}_&$]$/u.test(out)) return null;
      const name = q === "'" ? "'" : whole.slice(1, -1).toLowerCase();
      if (q !== "'" && HIDDEN.test(name)) return null;
      words.push({ t: name, quoted: true });
      out += whole;
      i += whole.length;
      continue;
    }
    const word = /^[\p{L}_][\p{L}\p{N}_]*/u.exec(rest)?.[0];
    if (word) {
      const t = word.toLowerCase();
      if (!words.length && !FIRST.has(t)) return null;
      if (not(t)) return null;
      words.push({ t });
      out += word;
      i += word.length;
      continue;
    }
    const number = /^\d[\p{L}\p{N}_.]*/u.exec(rest)?.[0];
    if (number) {
      if (!words.length) return null;
      words.push({ t: number });
      out += number;
      i += number.length;
      continue;
    }
    if (rest.startsWith("/*")) return null;
    const c = rest[0];
    if (!words.length || !(postgres ? "+-*/%<>=!~^|&?.,():[]@#" : "+-*/%<>=!~^|&?.,():[]").includes(c)) return null;
    if (c === "(") {
      const [last, before] = [words.at(-1)!, words.at(-2)];
      // A name before a bracket is a function, unless it names a column list ("as t (a, b)").
      const names = !!before && !before.quoted && /^(as|with|recursive)$/.test(before.t);
      if (last.quoted ? last.t !== "'" && !names : /^[\p{L}_]/u.test(last.t) && !names && !(BEFORE.has(last.t) || (READS.has(last.t) && before?.t !== "."))) return null;
    }
    words.push({ t: c });
    out += c;
    i++;
  }
  return words.length > 1 ? out.trim() : null;
}

const KEY = /^(sql|query|statement)$/i;
const POSTGRES = /postgres|supabase|neon\b|timescale|\bpg\b/i;
const RUNS = /^(sql|query|statement|run|execute|exec|read|db|database|pg|postgres|mysql|sqlite|a|the)$/;
/** What may go in beside a query where the app doesn't say what else its tool takes: only where it is run. */
const WHERE = /^(project|branch|database|db|schema|organization|org)(_?(id|ref|name))?$/i;
type Takes = Pick<AppTool, "name" | "description" | "inputSchema">;

/** What it takes, by name. Null: the app doesn't say (Claude Code passes on only the names of its tools). */
function takes(t: Takes): Record<string, { type?: unknown } | null> | null {
  const p = (t.inputSchema as { properties?: unknown } | null)?.properties;
  return p && typeof p === "object" ? (p as Record<string, { type?: unknown } | null>) : null;
}

/** Is this a tool that takes a query? Where the app doesn't say what it takes, only one whose whole name says that it runs SQL. */
export function takesQuery(t: Takes): boolean {
  const words = t.name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const runs = words.every((w) => RUNS.test(w));
  const props = takes(t);
  if (!props) return runs && words.includes("sql");
  const keys = Object.entries(props).filter(([k, v]) => KEY.test(k) && v?.type === "string");
  return keys.length === 1 && (words.includes("sql") || (runs && words.some((w) => /^(query|statement)$/.test(w)))) && /sql|database|postgres/i.test(`${t.name} ${t.description} ${keys[0][0]}`);
}

/** This use of a tool that takes a query only reads: the input as it is sent. Null: that isn't certain. */
export function readingUse(app: string, t: Takes, input: Record<string, unknown>): Record<string, unknown> | null {
  if (!takesQuery(t)) return null;
  const props = takes(t);
  const keys = Object.keys(input).filter((k) => KEY.test(k));
  const key = keys[0];
  if (keys.length !== 1 || typeof input[key] !== "string" || (props && props[key]?.type !== "string")) return null;
  // (Whatever else goes in only says where, or how much.)
  for (const [k, v] of Object.entries(input)) if (k !== key && ((!props && !WHERE.test(k)) || !(typeof v === "number" || typeof v === "boolean" || v === null || (typeof v === "string" && v.length <= 200 && !/[;\s]/.test(v))))) return null;
  const postgres = POSTGRES.test(`${app} ${t.name} ${t.description}`);
  const sql = readingSql(input[key], postgres);
  return sql === null ? null : { ...input, [key]: postgres ? `set transaction read only;\n${sql}` : sql };
}
