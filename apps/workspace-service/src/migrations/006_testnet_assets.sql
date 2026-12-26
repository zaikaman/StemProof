-- Preserve existing operator choices and the checksum of migration 004.
INSERT INTO settlement_assets
  (network_id, contract_id, symbol, asset_kind, decimals, allows_fresh_g_creation, active)
SELECT 'cee0302d59844d32bdca915c8203dd44b33fbb7edc19051ea37abedf28ecd472',
       contract_id, symbol, kind, 7, fresh, true
FROM (VALUES
  ('CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC', 'XLM', 'native', true),
  ('CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA', 'USDC', 'sep41_stablecoin', false)
) AS assets(contract_id, symbol, kind, fresh)
WHERE current_setting('stemproof.migration_target', true) = 'testnet'
ON CONFLICT (network_id, contract_id) DO NOTHING;
