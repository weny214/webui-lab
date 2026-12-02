// Public client credentials. Data authorization is enforced by PostgreSQL RLS.
export function createSupabaseClient(sdk) {
  return sdk?.createClient(
    'https://qghxpfbucsmwppawcjbe.supabase.co',
    'sb_publishable_Cv9ALfiPscOdd1VvhGtZZQ_G8fWm1V0'
  );
}
