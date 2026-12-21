package main

import (
	"crypto/md5"
	"crypto/sha256"
	"crypto/tls"
	"database/sql"
	"fmt"
	"os/exec"
)

func handler(db *sql.DB, user string) {
	// ruleid: sg-go-sql-injection
	db.Query(fmt.Sprintf("SELECT * FROM users WHERE name = '%s'", user))
	// ruleid: sg-go-sql-injection
	db.Exec("DELETE FROM users WHERE name = '" + user + "'")
	// ok: sg-go-sql-injection
	db.Query("SELECT * FROM users WHERE name = $1", user)

	// ruleid: sg-go-command-injection
	exec.Command("sh", "-c", "ping "+user)
	// ok: sg-go-command-injection
	exec.Command("git", "log", user)

	// ruleid: sg-go-tls-verification-disabled
	_ = &tls.Config{InsecureSkipVerify: true}
	// ok: sg-go-tls-verification-disabled
	_ = &tls.Config{MinVersion: tls.VersionTLS12}

	// ruleid: sg-go-weak-hash
	md5.Sum([]byte(user))
	// ok: sg-go-weak-hash
	sha256.Sum256([]byte(user))
}
