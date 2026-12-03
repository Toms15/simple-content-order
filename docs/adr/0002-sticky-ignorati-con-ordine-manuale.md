# Gli articoli sticky non scavalcano l'ordine manuale

Sulle query a cui si applica l'ordine manuale, gli articoli sticky non vengono portati in cima: restano nella posizione decisa nella Pagina Ordina (`ignore_sticky_posts`). È una deviazione voluta dal comportamento nativo di WordPress: chi ordina a mano vuole che la sequenza visibile sia esattamente quella che ha scelto. Le query con un `orderby` esplicito, a cui l'ordine manuale non si applica (vedi ADR-0001), mantengono il comportamento sticky nativo.
