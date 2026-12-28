CREATE VIRTUAL TABLE `search_index` USING fts5(`kind` UNINDEXED, `ref` UNINDEXED, `path` UNINDEXED, `title`, `body`, tokenize = 'porter unicode61 remove_diacritics 2');
