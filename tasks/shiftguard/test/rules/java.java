import java.io.ObjectInputStream;
import java.security.MessageDigest;
import java.sql.Connection;
import java.sql.Statement;
import javax.net.ssl.HostnameVerifier;
import javax.net.ssl.SSLSession;

class Handler {
  void run(Statement stmt, Connection conn, ObjectInputStream in, String user)
      throws Exception {
    // ruleid: sg-java-sql-injection
    stmt.executeQuery("SELECT * FROM users WHERE name = '" + user + "'");
    // ok: sg-java-sql-injection
    conn.prepareStatement("SELECT * FROM users WHERE name = ?");

    // ruleid: sg-java-command-injection
    Runtime.getRuntime().exec("ping " + user);
    // ruleid: sg-java-command-injection
    new ProcessBuilder("sh", "-c", user);
    // ok: sg-java-command-injection
    new ProcessBuilder("git", "log", user);

    // ruleid: sg-java-insecure-deserialization
    Object o = in.readObject();

    // ruleid: sg-java-weak-hash
    MessageDigest.getInstance("MD5");
    // ok: sg-java-weak-hash
    MessageDigest.getInstance("SHA-256");

    // ruleid: sg-java-trust-all-certificates
    HostnameVerifier hv = (String h, SSLSession s) -> true;
  }
}
