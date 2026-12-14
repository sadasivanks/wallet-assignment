CREATE TABLE IF NOT EXISTS wallets (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  balance     INT UNSIGNED    NOT NULL DEFAULT 10,
  created_at  TIMESTAMP(3)    NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at  TIMESTAMP(3)    NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  CONSTRAINT chk_balance_range CHECK (balance BETWEEN 0 AND 10)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS wallet_transactions (
  id          CHAR(36)        NOT NULL,
  wallet_id   BIGINT UNSIGNED NOT NULL,
  request_id  VARCHAR(128)    NOT NULL,
  amount      INT             NOT NULL,
  created_at  TIMESTAMP(3)    NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_tx_wallet_request (wallet_id, request_id),
  KEY idx_tx_wallet_created (wallet_id, created_at),
  CONSTRAINT fk_tx_wallet FOREIGN KEY (wallet_id) REFERENCES wallets(id),
  CONSTRAINT chk_amount CHECK (amount = -1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS wallet_requests (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  wallet_id      BIGINT UNSIGNED NOT NULL,
  request_id     VARCHAR(128)    NOT NULL,
  status         ENUM('success','insufficient_credits') NOT NULL,
  transaction_id CHAR(36)        NULL,
  balance_after  INT UNSIGNED    NULL,
  created_at     TIMESTAMP(3)    NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_req_wallet_request (wallet_id, request_id),
  CONSTRAINT fk_req_wallet FOREIGN KEY (wallet_id) REFERENCES wallets(id),
  CONSTRAINT fk_req_tx     FOREIGN KEY (transaction_id) REFERENCES wallet_transactions(id),
  CONSTRAINT chk_req_shape CHECK (
    (status = 'success' AND transaction_id IS NOT NULL AND balance_after IS NOT NULL) OR
    (status = 'insufficient_credits' AND transaction_id IS NULL)
  )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
