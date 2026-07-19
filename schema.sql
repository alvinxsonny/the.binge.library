CREATE TABLE IF NOT EXISTS users (
  id INT AUTO_INCREMENT PRIMARY KEY,
  username VARCHAR(50) UNIQUE NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS shows (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  show_id INT NOT NULL,
  name VARCHAR(255) NOT NULL,
  image VARCHAR(512),
  genres TEXT, -- Stored as JSON string
  rating DECIMAL(3,1),
  status VARCHAR(50),
  network VARCHAR(255),
  summary TEXT,
  url VARCHAR(512),
  premiered VARCHAR(20),
  column_name VARCHAR(50) NOT NULL,
  added_at BIGINT,
  next_episode_check_date BIGINT,
  next_episode_date VARCHAR(20),
  UNIQUE KEY unique_user_show (user_id, show_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS watched_episodes (
  user_id INT NOT NULL,
  show_id INT NOT NULL,
  episode_id INT NOT NULL,
  PRIMARY KEY (user_id, show_id, episode_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS watched_seasons (
  user_id INT NOT NULL,
  show_id INT NOT NULL,
  season_number INT NOT NULL,
  PRIMARY KEY (user_id, show_id, season_number),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
