using GymBro.Api.Data;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace GymBro.Api.Data.Migrations
{
    /// <summary>
    /// Additive. The how-to videos found for each library exercise, one row per exercise for everyone, with when
    /// they were fetched (they're kept 30 days at most).
    /// </summary>
    [DbContext(typeof(AppDbContext))]
    [Migration("20261209090000_AddExerciseVideos")]
    public partial class AddExerciseVideos : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "exercise_videos",
                columns: table => new
                {
                    exercise_id = table.Column<string>(type: "character varying(128)", maxLength: 128, nullable: false),
                    fetched_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    videos = table.Column<string>(type: "text", nullable: false),
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_exercise_videos", x => x.exercise_id);
                });

            migrationBuilder.CreateIndex(name: "IX_exercise_videos_fetched_at", table: "exercise_videos", column: "fetched_at");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(name: "exercise_videos");
        }
    }
}
