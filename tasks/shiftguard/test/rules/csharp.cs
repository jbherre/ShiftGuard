using System.Diagnostics;
using System.Security.Cryptography;

class Handler
{
    void Run(string user, HttpClientHandler handler)
    {
        // ruleid: sg-cs-sql-injection
        var cmd = new SqlCommand("SELECT * FROM Users WHERE Name = '" + user + "'");
        // ruleid: sg-cs-sql-injection
        var cmd2 = new SqlCommand($"SELECT * FROM Users WHERE Name = '{user}'");
        // ok: sg-cs-sql-injection
        var cmd3 = new SqlCommand("SELECT * FROM Users WHERE Name = @name");

        // ruleid: sg-cs-insecure-deserialization
        var bf = new BinaryFormatter();

        // ruleid: sg-cs-weak-hash
        var h = MD5.Create();
        // ok: sg-cs-weak-hash
        var h2 = SHA256.Create();

        // ruleid: sg-cs-tls-verification-disabled
        handler.ServerCertificateCustomValidationCallback = (msg, cert, chain, errors) => true;

        // ruleid: sg-cs-command-injection
        Process.Start("cmd.exe", "/c ping " + user);
        // ok: sg-cs-command-injection
        Process.Start("cmd.exe", "/c dir");
    }
}
