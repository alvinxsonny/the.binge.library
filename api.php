<?php
/**
 * THE.BINGE.LIBRARY — PHP Backend API
 * Handles database operations, authentication routes, and session management.
 * Fully compatible with MySQL and InfinityFree hosting environment.
 */

// Enable session configuration with security enhancements
ini_set('session.cookie_httponly', 1);
ini_set('session.cookie_samesite', 'Lax');
if (isset($_SERVER['HTTPS']) && $_SERVER['HTTPS'] === 'on') {
    ini_set('session.cookie_secure', 1);
}
session_start();

// Set header for JSON output
header('Content-Type: application/json');

// Enable error reporting for troubleshooting (can be disabled in final production)
error_reporting(E_ALL);
ini_set('display_errors', 0);

// --- Environment Detection & Database Config ---
$isLocal = ($_SERVER['SERVER_NAME'] === 'localhost' || $_SERVER['SERVER_ADDR'] === '127.0.0.1' || $_SERVER['SERVER_NAME'] === '127.0.0.1');

if ($isLocal) {
    // Local development credentials (XAMPP / MAMP defaults)
    $db_host = '127.0.0.1';
    $db_user = 'root';
    $db_pass = '19241203';
    $db_name = 'binge_library';
} else {
    // InfinityFree credentials (Edit these when deploying to production)
    $db_host = 'sql102.infinityfree.com';
    $db_user = 'if0_42194941';
    $db_pass = 'UUgzdTmEQFrPn';
    $db_name = 'if0_42194941_binge_library';
}

// Google OAuth Client ID
$google_client_id = '1057565726429-akjhisk4fo0t12a1ggllimfp5qbeets4.apps.googleusercontent.com';

// Connect to Database
try {
    $dsn = "mysql:host=$db_host;dbname=$db_name;charset=utf8mb4";
    $options = [
        PDO::ATTR_ERRMODE            => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_EMULATE_PREPARES   => false,
    ];
    $pdo = new PDO($dsn, $db_user, $db_pass, $options);
} catch (PDOException $e) {
    echo json_encode(['error' => 'Database connection failed: ' . $e->getMessage()]);
    exit();
}

// Helper: Read JSON POST Input
function getJsonInput() {
    $input = file_get_contents('php://input');
    return json_decode($input, true) ?: [];
}

// Helper: Require Authentication
function requireAuth() {
    if (!isset($_SESSION['userId'])) {
        http_response_code(401);
        echo json_encode(['error' => 'Unauthorized. Please log in.']);
        exit();
    }
    return $_SESSION['userId'];
}

// Helper: Get local network IP for local development testing
function getLocalIp($isLocal) {
    $localIp = '127.0.0.1';
    if ($isLocal) {
        // macOS/Linux non-loopback IP retrieval via ifconfig
        exec("ifconfig | grep -Eo 'inet (addr:)?([0-9]*\\.){3}[0-9]*' | grep -Eo '([0-9]*\\.){3}[0-9]*' | grep -v '127.0.0.1'", $output);
        if (!empty($output)) {
            $localIp = trim($output[0]);
        }
        // Preserve port if accessing local server via port (e.g. localhost:8080)
        $hostParts = explode(':', $_SERVER['HTTP_HOST']);
        if (count($hostParts) > 1) {
            $localIp .= ':' . $hostParts[1];
        }
    }
    return $localIp;
}

// --- Action Router ---
$action = isset($_GET['action']) ? $_GET['action'] : '';

switch ($action) {

    // GET api.php?action=check-auth
    case 'check-auth':
        if (isset($_SESSION['userId'])) {
            $picture = isset($_SESSION['picture']) ? $_SESSION['picture'] : '';
            if (empty($picture)) {
                try {
                    $uStmt = $pdo->prepare('SELECT picture FROM users WHERE id = ?');
                    $uStmt->execute([$_SESSION['userId']]);
                    $row = $uStmt->fetch();
                    if ($row && !empty($row['picture'])) {
                        $picture = $row['picture'];
                        $_SESSION['picture'] = $picture;
                    }
                } catch (Exception $e) {}
            }
            echo json_encode([
                'authenticated' => true, 
                'username' => $_SESSION['username'],
                'picture' => $picture,
                'localIp' => getLocalIp($isLocal)
            ]);
        } else {
            echo json_encode([
                'authenticated' => false,
                'localIp' => getLocalIp($isLocal)
            ]);
        }
        break;

    // POST api.php?action=google-auth
    case 'google-auth':
        $data = getJsonInput();
        $idToken = isset($data['id_token']) ? trim($data['id_token']) : '';
        $accessToken = isset($data['access_token']) ? trim($data['access_token']) : '';

        if (empty($idToken) && empty($accessToken)) {
            http_response_code(400);
            echo json_encode(['error' => 'Google authorization token is required.']);
            break;
        }

        $tokenInfo = null;
        if (!empty($accessToken)) {
            // Fetch profile using Google OAuth2 UserInfo endpoint
            $verifyUrl = 'https://www.googleapis.com/oauth2/v3/userinfo';
            if (function_exists('curl_init')) {
                $ch = curl_init();
                curl_setopt($ch, CURLOPT_URL, $verifyUrl);
                curl_setopt($ch, CURLOPT_HTTPHEADER, ['Authorization: Bearer ' . $accessToken]);
                curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
                curl_setopt($ch, CURLOPT_USERAGENT, 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)');
                curl_setopt($ch, CURLOPT_SSL_VERIFYPEER, true);
                curl_setopt($ch, CURLOPT_TIMEOUT, 10);
                $response = curl_exec($ch);
                $httpCode = curl_getinfo($ch, CURLINFO_HTTP_CODE);
                curl_close($ch);
                if ($httpCode === 200 && $response) {
                    $tokenInfo = json_decode($response, true);
                }
            } else {
                $context = stream_context_create([
                    'http' => [
                        'method' => 'GET',
                        'header' => "Authorization: Bearer " . $accessToken . "\r\nUser-Agent: Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)\r\n",
                        'timeout' => 10,
                        'ignore_errors' => true
                    ]
                ]);
                $response = @file_get_contents($verifyUrl, false, $context);
                if ($response) {
                    $tokenInfo = json_decode($response, true);
                }
            }
        } else {
            // Verify ID token with Google's tokeninfo endpoint
            $verifyUrl = 'https://oauth2.googleapis.com/tokeninfo?id_token=' . urlencode($idToken);
            if (function_exists('curl_init')) {
                $ch = curl_init();
                curl_setopt($ch, CURLOPT_URL, $verifyUrl);
                curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
                curl_setopt($ch, CURLOPT_USERAGENT, 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)');
                curl_setopt($ch, CURLOPT_SSL_VERIFYPEER, true);
                curl_setopt($ch, CURLOPT_TIMEOUT, 10);
                $response = curl_exec($ch);
                $httpCode = curl_getinfo($ch, CURLINFO_HTTP_CODE);
                curl_close($ch);
                if ($httpCode === 200 && $response) {
                    $tokenInfo = json_decode($response, true);
                }
            } else {
                $context = stream_context_create([
                    'http' => [
                        'header' => "User-Agent: Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)\r\n",
                        'timeout' => 10,
                        'ignore_errors' => true
                    ]
                ]);
                $response = @file_get_contents($verifyUrl, false, $context);
                if ($response) {
                    $tokenInfo = json_decode($response, true);
                }
            }

            if ($tokenInfo && isset($tokenInfo['aud']) && $tokenInfo['aud'] !== $google_client_id) {
                http_response_code(401);
                echo json_encode(['error' => 'Token audience mismatch.']);
                break;
            }
        }

        if (!$tokenInfo || empty($tokenInfo['sub']) || empty($tokenInfo['email'])) {
            http_response_code(401);
            echo json_encode(['error' => 'Invalid or expired Google token.']);
            break;
        }

        $googleId = $tokenInfo['sub'];
        $email = strtolower(trim($tokenInfo['email']));
        $name = isset($tokenInfo['name']) ? trim($tokenInfo['name']) : '';
        $picture = isset($tokenInfo['picture']) ? trim($tokenInfo['picture']) : '';

        try {
            // 1. Check if user already exists with this google_id
            $stmt = $pdo->prepare('SELECT * FROM users WHERE google_id = ?');
            $stmt->execute([$googleId]);
            $user = $stmt->fetch();

            if (!$user) {
                // 2. Check if an existing account has this email (for seamless migration)
                $stmt = $pdo->prepare('SELECT * FROM users WHERE LOWER(email) = ?');
                $stmt->execute([$email]);
                $user = $stmt->fetch();

                if ($user) {
                    // Link the Google ID to the existing account
                    $updateStmt = $pdo->prepare('UPDATE users SET google_id = ? WHERE id = ?');
                    $updateStmt->execute([$googleId, $user['id']]);
                } else {
                    // 3. New user registration via Google: Use exact email prefix as username
                    $parts = explode('@', $email);
                    $baseUsername = preg_replace('/[^a-zA-Z0-9._-]/', '', $parts[0]);
                    if (empty($baseUsername)) {
                        $baseUsername = 'user';
                    }
                    $baseUsername = substr($baseUsername, 0, 40);

                    // Ensure uniqueness of username in case of collisions
                    $username = $baseUsername;
                    $counter = 1;
                    while (true) {
                        $checkStmt = $pdo->prepare('SELECT id FROM users WHERE username = ?');
                        $checkStmt->execute([$username]);
                        if (!$checkStmt->fetch()) {
                            break;
                        }
                        $username = substr($baseUsername, 0, 35) . $counter;
                        $counter++;
                    }

                    $insertStmt = $pdo->prepare('INSERT INTO users (username, google_id, email) VALUES (?, ?, ?)');
                    $insertStmt->execute([$username, $googleId, $email]);
                    $userId = $pdo->lastInsertId();

                    $stmt = $pdo->prepare('SELECT * FROM users WHERE id = ?');
                    $stmt->execute([$userId]);
                    $user = $stmt->fetch();
                }
            }

            // Update user profile picture if provided and column exists
            if (!empty($picture)) {
                try {
                    $picStmt = $pdo->prepare('UPDATE users SET picture = ? WHERE id = ?');
                    $picStmt->execute([$picture, $user['id']]);
                    $user['picture'] = $picture;
                } catch (Exception $e) {
                    // Picture column might not exist yet, continue safely
                }
            }

            // Set session
            $_SESSION['userId'] = $user['id'];
            $_SESSION['username'] = $user['username'];
            $_SESSION['picture'] = !empty($picture) ? $picture : (isset($user['picture']) ? $user['picture'] : '');

            echo json_encode([
                'success' => true,
                'username' => $user['username'],
                'picture' => $_SESSION['picture'],
                'localIp' => getLocalIp($isLocal)
            ]);
        } catch (Exception $e) {
            http_response_code(500);
            echo json_encode(['error' => 'Authentication failed: ' . $e->getMessage()]);
        }
        break;

    // POST api.php?action=register
    case 'register':
        $data = getJsonInput();
        $username = isset($data['username']) ? trim($data['username']) : '';
        $password = isset($data['password']) ? $data['password'] : '';

        if (empty($username) || empty($password)) {
            http_response_code(400);
            echo json_encode(['error' => 'Username and password are required.']);
            break;
        }

        if (strlen($username) < 3 || strlen($username) > 20) {
            http_response_code(400);
            echo json_encode(['error' => 'Username must be between 3 and 20 characters.']);
            break;
        }

        if (!preg_match('/^[a-zA-Z0-9_-]+$/', $username)) {
            http_response_code(400);
            echo json_encode(['error' => 'Username can only contain alphanumeric characters, underscores, and hyphens.']);
            break;
        }

        if (strlen($password) < 6) {
            http_response_code(400);
            echo json_encode(['error' => 'Password must be at least 6 characters long.']);
            break;
        }

        try {
            // Check if username is taken
            $stmt = $pdo->prepare('SELECT id FROM users WHERE username = ?');
            $stmt->execute([$username]);
            if ($stmt->fetch()) {
                http_response_code(400);
                echo json_encode(['error' => 'Username is already taken.']);
                break;
            }

            // Create user
            $passwordHash = password_hash($password, PASSWORD_BCRYPT);
            $stmt = $pdo->prepare('INSERT INTO users (username, password_hash) VALUES (?, ?)');
            $stmt->execute([$username, $passwordHash]);
            $userId = $pdo->lastInsertId();

            // Set session
            $_SESSION['userId'] = $userId;
            $_SESSION['username'] = $username;

            http_response_code(201);
            echo json_encode(['success' => true, 'username' => $username, 'localIp' => getLocalIp($isLocal)]);
        } catch (Exception $e) {
            http_response_code(500);
            echo json_encode(['error' => 'Registration failed: ' . $e->getMessage()]);
        }
        break;

    // POST api.php?action=login
    case 'login':
        $data = getJsonInput();
        $username = isset($data['username']) ? trim($data['username']) : '';
        $password = isset($data['password']) ? $data['password'] : '';

        if (empty($username) || empty($password)) {
            http_response_code(400);
            echo json_encode(['error' => 'Username and password are required.']);
            break;
        }

        try {
            $stmt = $pdo->prepare('SELECT * FROM users WHERE username = ?');
            $stmt->execute([$username]);
            $user = $stmt->fetch();

            if (!$user || !password_verify($password, $user['password_hash'])) {
                http_response_code(400);
                echo json_encode(['error' => 'Invalid username or password.']);
                break;
            }

            // Set session
            $_SESSION['userId'] = $user['id'];
            $_SESSION['username'] = $user['username'];

            echo json_encode(['success' => true, 'username' => $user['username'], 'localIp' => getLocalIp($isLocal)]);
        } catch (Exception $e) {
            http_response_code(500);
            echo json_encode(['error' => 'Login failed: ' . $e->getMessage()]);
        }
        break;

    // POST api.php?action=logout
    case 'logout':
        $_SESSION = [];
        if (ini_get("session.use_cookies")) {
            $params = session_get_cookie_params();
            setcookie(session_name(), '', time() - 42000,
                $params["path"], $params["domain"],
                $params["secure"], $params["httponly"]
            );
        }
        session_destroy();
        echo json_encode(['success' => true]);
        break;

    // GET api.php?action=library
    case 'library':
        $userId = requireAuth();
        try {
            // Retrieve shows
            $stmt = $pdo->prepare('SELECT * FROM shows WHERE user_id = ?');
            $stmt->execute([$userId]);
            $shows = $stmt->fetchAll();

            // Retrieve episodes
            $stmt = $pdo->prepare('SELECT * FROM watched_episodes WHERE user_id = ?');
            $stmt->execute([$userId]);
            $episodes = $stmt->fetchAll();

            // Retrieve seasons
            $stmt = $pdo->prepare('SELECT * FROM watched_seasons WHERE user_id = ?');
            $stmt->execute([$userId]);
            $seasons = $stmt->fetchAll();

            // Structure final library object
            $library = [];
            foreach ($shows as $s) {
                $library[$s['show_id']] = [
                    'id' => (int)$s['show_id'],
                    'name' => $s['name'],
                    'image' => $s['image'],
                    'genres' => $s['genres'] ? json_decode($s['genres'], true) : [],
                    'rating' => $s['rating'] !== null ? (float)$s['rating'] : null,
                    'status' => $s['status'],
                    'network' => $s['network'],
                    'summary' => $s['summary'],
                    'url' => $s['url'],
                    'premiered' => $s['premiered'],
                    'column' => $s['column_name'],
                    'addedAt' => (int)$s['added_at'],
                    'nextEpisodeCheckDate' => $s['next_episode_check_date'] !== null ? (int)$s['next_episode_check_date'] : null,
                    'nextEpisodeDate' => $s['next_episode_date'],
                    'watchedEpisodes' => [],
                    'watchedSeasons' => []
                ];
            }

            foreach ($episodes as $e) {
                $sid = $e['show_id'];
                if (isset($library[$sid])) {
                    $library[$sid]['watchedEpisodes'][(int)$e['episode_id']] = true;
                }
            }

            foreach ($seasons as $s) {
                $sid = $s['show_id'];
                if (isset($library[$sid])) {
                    $library[$sid]['watchedSeasons'][(int)$s['season_number']] = true;
                }
            }

            echo json_encode(['library' => $library]);
        } catch (Exception $e) {
            http_response_code(500);
            echo json_encode(['error' => 'Failed to fetch library: ' . $e->getMessage()]);
        }
        break;

    // POST api.php?action=add-show
    case 'add-show':
        $userId = requireAuth();
        $data = getJsonInput();
        $showData = isset($data['showData']) ? $data['showData'] : null;
        $column = isset($data['column']) ? $data['column'] : '';

        if (!$showData || !isset($showData['id']) || empty($column)) {
            http_response_code(400);
            echo json_encode(['error' => 'Missing show payload parameters.']);
            break;
        }

        try {
            $genresJson = json_encode(isset($showData['genres']) ? $showData['genres'] : []);
            $stmt = $pdo->prepare('
                INSERT INTO shows 
                (user_id, show_id, name, image, genres, rating, status, network, summary, url, premiered, column_name, added_at, next_episode_check_date, next_episode_date) 
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON DUPLICATE KEY UPDATE 
                name = VALUES(name), image = VALUES(image), genres = VALUES(genres), rating = VALUES(rating), status = VALUES(status), 
                network = VALUES(network), summary = VALUES(summary), url = VALUES(url), premiered = VALUES(premiered), 
                column_name = VALUES(column_name), added_at = VALUES(added_at), 
                next_episode_check_date = VALUES(next_episode_check_date), next_episode_date = VALUES(next_episode_date)
            ');
            $stmt->execute([
                $userId,
                $showData['id'],
                $showData['name'],
                $showData['image'],
                $genresJson,
                $showData['rating'],
                $showData['status'],
                $showData['network'],
                $showData['summary'],
                $showData['url'],
                $showData['premiered'],
                $column,
                isset($showData['addedAt']) ? $showData['addedAt'] : time() * 1000,
                isset($showData['nextEpisodeCheckDate']) ? $showData['nextEpisodeCheckDate'] : null,
                isset($showData['nextEpisodeDate']) ? $showData['nextEpisodeDate'] : null
            ]);

            echo json_encode(['success' => true]);
        } catch (Exception $e) {
            http_response_code(500);
            echo json_encode(['error' => 'Failed to add show: ' . $e->getMessage()]);
        }
        break;

    // POST api.php?action=move-show
    case 'move-show':
        $userId = requireAuth();
        $data = getJsonInput();
        $showId = isset($data['showId']) ? $data['showId'] : '';
        $newColumn = isset($data['newColumn']) ? $data['newColumn'] : '';

        if (empty($showId) || empty($newColumn)) {
            http_response_code(400);
            echo json_encode(['error' => 'Missing showId or newColumn parameter.']);
            break;
        }

        try {
            $stmt = $pdo->prepare('UPDATE shows SET column_name = ? WHERE user_id = ? AND show_id = ?');
            $stmt->execute([$newColumn, $userId, $showId]);
            echo json_encode(['success' => true]);
        } catch (Exception $e) {
            http_response_code(500);
            echo json_encode(['error' => 'Failed to move show: ' . $e->getMessage()]);
        }
        break;

    // POST api.php?action=delete-show
    case 'delete-show':
        $userId = requireAuth();
        $data = getJsonInput();
        $showId = isset($data['showId']) ? $data['showId'] : '';

        if (empty($showId)) {
            http_response_code(400);
            echo json_encode(['error' => 'Missing showId parameter.']);
            break;
        }

        try {
            $stmt = $pdo->prepare('DELETE FROM shows WHERE user_id = ? AND show_id = ?');
            $stmt->execute([$userId, $showId]);
            echo json_encode(['success' => true]);
        } catch (Exception $e) {
            http_response_code(500);
            echo json_encode(['error' => 'Failed to delete show: ' . $e->getMessage()]);
        }
        break;

    // POST api.php?action=toggle-episode
    case 'toggle-episode':
        $userId = requireAuth();
        $data = getJsonInput();
        $showId = isset($data['showId']) ? $data['showId'] : null;
        $episodeId = isset($data['episodeId']) ? $data['episodeId'] : null;
        $isWatched = isset($data['isWatched']) ? $data['isWatched'] : null;

        if ($showId === null || $episodeId === null || $isWatched === null) {
            http_response_code(400);
            echo json_encode(['error' => 'Missing toggle parameters.']);
            break;
        }

        try {
            if ($isWatched) {
                $stmt = $pdo->prepare('INSERT IGNORE INTO watched_episodes (user_id, show_id, episode_id) VALUES (?, ?, ?)');
                $stmt->execute([$userId, $showId, $episodeId]);
            } else {
                $stmt = $pdo->prepare('DELETE FROM watched_episodes WHERE user_id = ? AND show_id = ? AND episode_id = ?');
                $stmt->execute([$userId, $showId, $episodeId]);
            }
            echo json_encode(['success' => true]);
        } catch (Exception $e) {
            http_response_code(500);
            echo json_encode(['error' => 'Failed to toggle episode: ' . $e->getMessage()]);
        }
        break;

    // POST api.php?action=toggle-season
    case 'toggle-season':
        $userId = requireAuth();
        $data = getJsonInput();
        $showId = isset($data['showId']) ? $data['showId'] : null;
        $seasonNumber = isset($data['seasonNumber']) ? $data['seasonNumber'] : null;
        $isChecked = isset($data['isChecked']) ? $data['isChecked'] : null;

        if ($showId === null || $seasonNumber === null || $isChecked === null) {
            http_response_code(400);
            echo json_encode(['error' => 'Missing toggle parameters.']);
            break;
        }

        try {
            if ($isChecked) {
                $stmt = $pdo->prepare('INSERT IGNORE INTO watched_seasons (user_id, show_id, season_number) VALUES (?, ?, ?)');
                $stmt->execute([$userId, $showId, $seasonNumber]);
            } else {
                $stmt = $pdo->prepare('DELETE FROM watched_seasons WHERE user_id = ? AND show_id = ? AND season_number = ?');
                $stmt->execute([$userId, $showId, $seasonNumber]);
            }
            echo json_encode(['success' => true]);
        } catch (Exception $e) {
            http_response_code(500);
            echo json_encode(['error' => 'Failed to toggle season: ' . $e->getMessage()]);
        }
        break;

    // POST api.php?action=toggle-season-episodes
    case 'toggle-season-episodes':
        $userId = requireAuth();
        $data = getJsonInput();
        $showId = isset($data['showId']) ? $data['showId'] : null;
        $episodeIds = isset($data['episodeIds']) ? $data['episodeIds'] : [];
        $isChecked = isset($data['isChecked']) ? $data['isChecked'] : null;

        if ($showId === null || !is_array($episodeIds) || $isChecked === null) {
            http_response_code(400);
            echo json_encode(['error' => 'Missing toggle parameters.']);
            break;
        }

        try {
            $pdo->beginTransaction();
            if ($isChecked) {
                $stmt = $pdo->prepare('INSERT IGNORE INTO watched_episodes (user_id, show_id, episode_id) VALUES (?, ?, ?)');
                foreach ($episodeIds as $epId) {
                    $stmt->execute([$userId, $showId, $epId]);
                }
            } else {
                $stmt = $pdo->prepare('DELETE FROM watched_episodes WHERE user_id = ? AND show_id = ? AND episode_id = ?');
                foreach ($episodeIds as $epId) {
                    $stmt->execute([$userId, $showId, $epId]);
                }
            }
            $pdo->commit();
            echo json_encode(['success' => true]);
        } catch (Exception $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            http_response_code(500);
            echo json_encode(['error' => 'Failed to toggle season episodes: ' . $e->getMessage()]);
        }
        break;

    // POST api.php?action=update-next-episode
    case 'update-next-episode':
        $userId = requireAuth();
        $data = getJsonInput();
        $showId = isset($data['showId']) ? $data['showId'] : null;
        $nextEpisodeCheckDate = isset($data['nextEpisodeCheckDate']) ? $data['nextEpisodeCheckDate'] : null;
        $nextEpisodeDate = isset($data['nextEpisodeDate']) ? $data['nextEpisodeDate'] : null;

        if ($showId === null || $nextEpisodeCheckDate === null) {
            http_response_code(400);
            echo json_encode(['error' => 'Missing update parameters.']);
            break;
        }

        try {
            $stmt = $pdo->prepare('UPDATE shows SET next_episode_check_date = ?, next_episode_date = ? WHERE user_id = ? AND show_id = ?');
            $stmt->execute([$nextEpisodeCheckDate, $nextEpisodeDate, $userId, $showId]);
            echo json_encode(['success' => true]);
        } catch (Exception $e) {
            http_response_code(500);
            echo json_encode(['error' => 'Failed to update next episode data: ' . $e->getMessage()]);
        }
        break;

    // POST api.php?action=sync-library
    case 'sync-library':
        $userId = requireAuth();
        $data = getJsonInput();
        $library = isset($data['library']) ? $data['library'] : null;

        if (!$library || !is_array($library)) {
            http_response_code(400);
            echo json_encode(['error' => 'Missing or invalid library sync object.']);
            break;
        }

        try {
            $pdo->beginTransaction();

            // Clear legacy records
            $stmt = $pdo->prepare('DELETE FROM shows WHERE user_id = ?');
            $stmt->execute([$userId]);
            $stmt = $pdo->prepare('DELETE FROM watched_episodes WHERE user_id = ?');
            $stmt->execute([$userId]);
            $stmt = $pdo->prepare('DELETE FROM watched_seasons WHERE user_id = ?');
            $stmt->execute([$userId]);

            // Prepared statements for synchronization
            $stmtShow = $pdo->prepare('
                INSERT INTO shows 
                (user_id, show_id, name, image, genres, rating, status, network, summary, url, premiered, column_name, added_at, next_episode_check_date, next_episode_date) 
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ');

            $stmtEpisode = $pdo->prepare('
                INSERT INTO watched_episodes (user_id, show_id, episode_id) VALUES (?, ?, ?)
            ');

            $stmtSeason = $pdo->prepare('
                INSERT INTO watched_seasons (user_id, show_id, season_number) VALUES (?, ?, ?)
            ');

            foreach ($library as $s) {
                $genresJson = json_encode(isset($s['genres']) ? $s['genres'] : []);
                $stmtShow->execute([
                    $userId,
                    $s['id'],
                    $s['name'],
                    $s['image'],
                    $genresJson,
                    $s['rating'],
                    $s['status'],
                    $s['network'],
                    $s['summary'],
                    $s['url'],
                    $s['premiered'],
                    $s['column'],
                    isset($s['addedAt']) ? $s['addedAt'] : time() * 1000,
                    isset($s['nextEpisodeCheckDate']) ? $s['nextEpisodeCheckDate'] : null,
                    isset($s['nextEpisodeDate']) ? $s['nextEpisodeDate'] : null
                ]);

                // Insert episodes check state
                if (isset($s['watchedEpisodes']) && is_array($s['watchedEpisodes'])) {
                    foreach ($s['watchedEpisodes'] as $epId => $val) {
                        if ($val) {
                            $stmtEpisode->execute([$userId, $s['id'], (int)$epId]);
                        }
                    }
                }

                // Insert seasons check state
                if (isset($s['watchedSeasons']) && is_array($s['watchedSeasons'])) {
                    foreach ($s['watchedSeasons'] as $seasonNum => $val) {
                        if ($val) {
                            $stmtSeason->execute([$userId, $s['id'], (int)$seasonNum]);
                        }
                    }
                }
            }

            $pdo->commit();
            echo json_encode(['success' => true]);
        } catch (Exception $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            http_response_code(500);
            echo json_encode(['error' => 'Library sync failed: ' . $e->getMessage()]);
        }
        break;

    // GET api.php?action=share&user=...
    case 'share':
        $username = isset($_GET['user']) ? trim($_GET['user']) : '';
        if (empty($username)) {
            header('Content-Type: text/plain; charset=utf-8');
            echo "Error: Username is required.";
            exit();
        }

        try {
            $stmt = $pdo->prepare('SELECT id FROM users WHERE username = ?');
            $stmt->execute([$username]);
            $user = $stmt->fetch();
            if (!$user) {
                header('Content-Type: text/plain; charset=utf-8');
                echo "Error: User not found.";
                exit();
            }

            $userId = $user['id'];
            $stmt = $pdo->prepare('SELECT * FROM shows WHERE user_id = ? ORDER BY added_at ASC');
            $stmt->execute([$userId]);
            $shows = $stmt->fetchAll();

            // Group shows by column
            $columns = [
                'want' => [],
                'watching' => [],
                'completed' => [],
                'discontinued' => []
            ];
            $columnLabels = [
                'want' => 'Want to Watch',
                'watching' => 'Watching',
                'completed' => 'Completed',
                'discontinued' => 'Discontinued'
            ];

            foreach ($shows as $show) {
                $col = $show['column_name'];
                if (isset($columns[$col])) {
                    $columns[$col][] = $show;
                }
            }

            // Generate text representation
            $borderLine = str_repeat("=", 66);
            $dashLine = str_repeat("-", 66);

            $text = "";
            $text .= $borderLine . "\n";
            $text .= "                       THE.BINGE.LIBRARY\n";
            $text .= "                        EXPORTED LIST\n";
            $text .= $borderLine . "\n";

            // Format date (e.g. 06/24/2026, 04:31 PM)
            date_default_timezone_set('UTC'); // Or set a default
            $formattedDate = date('m/d/Y, h:i A');
            
            $text .= "Date: " . $formattedDate . " (UTC)\n";
            $text .= $dashLine . "\n\n";

            $counts = ['want' => 0, 'watching' => 0, 'completed' => 0, 'discontinued' => 0];
            $colsOrder = ['want', 'watching', 'completed', 'discontinued'];

            foreach ($colsOrder as $col) {
                $colShows = $columns[$col];
                $counts[$col] = count($colShows);

                $text .= "[ " . strtoupper($columnLabels[$col]) . " ]\n";
                $text .= $dashLine . "\n";

                if (empty($colShows)) {
                    $text .= "  (No shows in this category)\n";
                } else {
                    foreach ($colShows as $index => $show) {
                        $num = str_pad($index + 1, 2, "0", STR_PAD_LEFT);
                        $year = $show['premiered'] ? substr($show['premiered'], 0, 4) : "Unknown";
                        $rating = $show['rating'] !== null ? "★ " . number_format($show['rating'], 1) : "Unrated";
                        $status = $show['status'] ? $show['status'] : "Unknown";
                        $network = $show['network'] ? " | Net: " . $show['network'] : "";

                        $text .= $num . ". " . strtoupper($show['name']) . "\n";
                        $text .= "    Premiered: " . $year . "  |  Rating: " . $rating . "  |  Status: " . $status . $network . "\n";
                    }
                }
                $text .= "\n";
            }

            $totalCount = count($shows);

            $text .= $borderLine . "\n";
            $text .= "                            SUMMARY\n";
            $text .= $borderLine . "\n";
            $text .= "WANT TO WATCH:    " . $counts['want'] . "\n";
            $text .= "WATCHING:         " . $counts['watching'] . "\n";
            $text .= "COMPLETED:        " . $counts['completed'] . "\n";
            $text .= "DISCONTINUED:     " . $counts['discontinued'] . "\n";
            $text .= $dashLine . "\n";
            $text .= "TOTAL SERIES:     " . $totalCount . "\n";
            $text .= $borderLine . "\n";
            $text .= "                        MADE BY ALVIN\n";
            $text .= $borderLine . "\n";

            // Serve text download or landing page
            if (isset($_GET['download']) && $_GET['download'] === '1') {
                header('Content-Type: text/plain; charset=utf-8');
                header('Content-Disposition: attachment; filename="binge_library_' . date('Y-m-d') . '.txt"');
                echo $text;
                exit();
            }

            // Otherwise, serve a beautiful neo-brutalist landing page
            header('Content-Type: text/html; charset=utf-8');
            ?>
<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title><?php echo htmlspecialchars($username); ?>'s Watchlist - The Binge Library</title>
    <link rel="preconnect" href="https://fonts.googleapis.com" />
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
    <link href="https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@400;500;600;700&display=swap" rel="stylesheet" />
    <style>
        :root {
            --bg: #e8e4df;
            --surface: #f3f0eb;
            --border-color: #1a1a1a;
            --border: 3px solid var(--border-color);
            --col-want: #ff6b35;
            --text-primary: #1a1a1a;
            --text-secondary: #5a5a5a;
            --font: "Space Grotesk", sans-serif;
            --shadow: 4px 4px 0px var(--border-color);
            --radius: 8px;
            --dot-color: #c9c4bc;
        }
        * {
            margin: 0;
            padding: 0;
            box-sizing: border-box;
        }
        body {
            font-family: var(--font);
            background-color: var(--bg);
            background-image: radial-gradient(circle, var(--dot-color) 1.2px, transparent 1.2px);
            background-size: 22px 22px;
            color: var(--text-primary);
            min-height: 100vh;
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            padding: 20px;
        }
        .container {
            width: 100%;
            max-width: 600px;
            background: var(--surface);
            border: var(--border);
            box-shadow: var(--shadow);
            border-radius: var(--radius);
            padding: 24px;
            display: flex;
            flex-direction: column;
            gap: 20px;
        }
        .header {
            display: flex;
            align-items: center;
            justify-content: space-between;
            border-bottom: var(--border);
            padding-bottom: 16px;
        }
        .logo {
            font-weight: 700;
            font-size: 1.25rem;
            text-transform: uppercase;
            letter-spacing: -0.5px;
            display: flex;
            align-items: center;
            gap: 4px;
        }
        .logo span {
            color: var(--text-primary);
        }
        .logo .accent {
            color: var(--col-want);
        }
        .user-tag {
            font-size: 0.75rem;
            font-weight: 700;
            background: #ffffff;
            border: 2px solid var(--border-color);
            padding: 4px 8px;
            border-radius: 4px;
            text-transform: uppercase;
        }
        .watchlist-pre {
            background: #ffffff;
            border: var(--border);
            border-radius: 6px;
            padding: 16px;
            font-family: monospace;
            font-size: 11px;
            line-height: 1.4;
            overflow-x: auto;
            white-space: pre;
            max-height: 380px;
            overflow-y: auto;
            box-shadow: inset 2px 2px 0px rgba(0, 0, 0, 0.05);
        }
        .actions {
            display: flex;
            gap: 12px;
        }
        .btn {
            flex: 1;
            font-family: var(--font);
            font-size: 0.85rem;
            font-weight: 700;
            text-align: center;
            text-transform: uppercase;
            text-decoration: none;
            padding: 12px;
            border: var(--border);
            border-radius: 6px;
            cursor: pointer;
            transition: all 120ms ease;
            box-shadow: 3px 3px 0px var(--border-color);
            display: flex;
            align-items: center;
            justify-content: center;
            gap: 8px;
        }
        .btn-download {
            background: var(--col-want);
            color: #ffffff;
        }
        .btn-download:hover {
            transform: translate(-1px, -1px);
            box-shadow: 4px 4px 0px var(--border-color);
            background: #e55a2b;
        }
        .btn-download:active {
            transform: translate(2px, 2px);
            box-shadow: 1px 1px 0px var(--border-color);
        }
        .btn-copy {
            background: #ffffff;
            color: var(--text-primary);
        }
        .btn-copy:hover {
            transform: translate(-1px, -1px);
            box-shadow: 4px 4px 0px var(--border-color);
            background: var(--bg);
        }
        .btn-copy:active {
            transform: translate(2px, 2px);
            box-shadow: 1px 1px 0px var(--border-color);
        }
        .footer-note {
            font-size: 0.65rem;
            font-weight: 700;
            text-transform: uppercase;
            letter-spacing: 2px;
            color: var(--text-secondary);
            text-align: center;
            margin-top: 10px;
        }
        .footer-note a {
            color: var(--col-want);
            text-decoration: none;
        }
        .footer-note a:hover {
            text-decoration: underline;
        }
        @media (max-width: 480px) {
            .actions {
                flex-direction: column;
            }
            .watchlist-pre {
                font-size: 10px;
                padding: 10px;
            }
        }
    </style>
</head>
<body>
    <div class="container">
        <div class="header">
            <div class="logo">
                <span>the.binge</span><span class="accent">.library</span>
            </div>
            <div class="user-tag">@<?php echo htmlspecialchars($username); ?></div>
        </div>
        <pre class="watchlist-pre" id="watchlist-text"><?php echo htmlspecialchars($text); ?></pre>
        <div class="actions">
            <a href="api.php?action=share&user=<?php echo urlencode($username); ?>&download=1" class="btn btn-download">
                <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
                    <polyline points="7 10 12 15 17 10"></polyline>
                    <line x1="12" y1="15" x2="12" y2="3"></line>
                </svg>
                Download List
            </a>
            <button class="btn btn-copy" id="btn-copy" onclick="copyList()">
                <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" id="copy-icon">
                    <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
                    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
                </svg>
                <span id="copy-btn-text">Copy List</span>
            </button>
        </div>
    </div>
    <div class="footer-note">
        Made by <a href="https://www.alvinsonny.me" target="_blank" rel="noopener noreferrer">Alvin</a>
    </div>

    <script>
        function copyList() {
            const text = document.getElementById('watchlist-text').textContent;
            navigator.clipboard.writeText(text).then(() => {
                const btn = document.getElementById('btn-copy');
                const btnText = document.getElementById('copy-btn-text');
                btnText.textContent = "Copied!";
                btn.style.background = '#e2eeea';
                btn.style.borderColor = '#00b894';
                setTimeout(() => {
                    btnText.textContent = "Copy List";
                    btn.style.background = '#ffffff';
                    btn.style.borderColor = 'var(--border-color)';
                }, 2000);
            }).catch(err => {
                console.error('Failed to copy text: ', err);
            });
        }
    </script>
</body>
</html>
            <?php
            exit();

        } catch (Exception $e) {
            header('Content-Type: text/plain; charset=utf-8');
            echo "Error: Query failed - " . $e->getMessage();
            exit();
        }
        break;

    default:
        http_response_code(404);
        echo json_encode(['error' => 'API endpoint action not found.']);
        break;
}
