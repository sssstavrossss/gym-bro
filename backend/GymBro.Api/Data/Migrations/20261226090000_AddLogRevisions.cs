using GymBro.Api.Data;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace GymBro.Api.Data.Migrations
{
    /// <summary>
    /// A revision on every food log row, from a counter per user that a trigger raises on each insert and update
    /// (<see cref="LogRevision"/>), so the phone can tell which of two answers about an entry, or two lists of a day,
    /// is newer (#400). Rows from before stay at 0.
    /// </summary>
    [DbContext(typeof(AppDbContext))]
    [Migration("20261226090000_AddLogRevisions")]
    public partial class AddLogRevisions : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<long>(
                name: "revision",
                table: "log_entries",
                type: "bigint",
                nullable: false,
                defaultValue: 0L);

            migrationBuilder.CreateTable(
                name: "log_revisions",
                columns: table => new
                {
                    user_id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    value = table.Column<long>(type: "bigint", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_log_revisions", x => x.user_id);
                    table.ForeignKey(
                        name: "FK_log_revisions_users_user_id",
                        column: x => x.user_id,
                        principalTable: "users",
                        principalColumn: "object_id",
                        onDelete: ReferentialAction.Cascade);
                });

            // The upsert locks the user's counter row until the write commits, so revisions follow commit order.
            migrationBuilder.Sql("""
                CREATE FUNCTION log_entries_next_revision() RETURNS trigger LANGUAGE plpgsql AS $$
                BEGIN
                    INSERT INTO log_revisions (user_id, value) VALUES (NEW.user_id, 1)
                    ON CONFLICT (user_id) DO UPDATE SET value = log_revisions.value + 1
                    RETURNING value INTO NEW.revision;
                    RETURN NEW;
                END;
                $$;

                CREATE TRIGGER log_entries_revision BEFORE INSERT OR UPDATE ON log_entries
                FOR EACH ROW EXECUTE FUNCTION log_entries_next_revision();
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("""
                DROP TRIGGER log_entries_revision ON log_entries;
                DROP FUNCTION log_entries_next_revision();
                """);

            migrationBuilder.DropTable(
                name: "log_revisions");

            migrationBuilder.DropColumn(
                name: "revision",
                table: "log_entries");
        }
    }
}
