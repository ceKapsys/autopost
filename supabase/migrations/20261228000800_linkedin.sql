-- On its own, because Postgres cannot use a new value in the same transaction that adds it.
alter type public.platform add value 'linkedin';
